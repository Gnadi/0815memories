/**
 * A one-off clean-up of the whole Cloudinary account, run by hand with
 * scripts/cloudinary-cleanup.mjs. Not a Cloud Function.
 *
 * The daily clean-up (functions/mediaPurge.js) only ever deletes files the
 * ledger signed, and the weekly inventory (functions/mediaInventory.js) only
 * counts the files from before the ledger. Neither looks outside `kaydo/`. An
 * account used since before Kaydo uploaded anything holds three more kinds of
 * file nothing removes: old files under `kaydo/` no family claimed, old ones
 * whose last document let them go (`unused` legacy entries, which are kept
 * forever), and whatever was put in the account outside `kaydo/`.
 *
 * Every file in the account gets one verdict:
 *
 * - `in-use`: a document names it, or the ledger says one does. Kept.
 * - `managed`: a file signUpload signed that is not attached. The daily
 *   clean-up deletes it in its own time, with its reservations; left to it.
 * - `orphan`: a file from before the ledger under `kaydo/` that no document
 *   names, unclaimed or `unused`. Deleted with `--delete`.
 * - `outside`: a file outside `kaydo/` that no document names. Kaydo never
 *   uploaded there. Deleted only with `--delete --outside`.
 * - `review`: anything this cannot account for (a signed id the ledger does
 *   not know, a delivery type Kaydo never used, a ledger entry in a state an
 *   old file should not have). Never deleted here.
 *
 * "Names it" is decided from the documents themselves, not from the ledger: the
 * public id appears in some string of some document, `mediaRefs` included,
 * which is where the app writes the files inside encrypted rich text. That is
 * only complete for a family that has indexed its media (Settings → Index your
 * photos and videos), so nothing is deleted while any family has not. A false
 * match (a short id that happens to occur in some text) only keeps a file.
 *
 * Nothing here imports firebase-admin: Firestore, the documents, Cloudinary
 * and the clock come in as arguments, so the tests can stand them in.
 */
import { MEDIA_ASSETS, MEDIA_RATES, MEDIA_USAGE } from './mediaSigning.js'
import { MEDIA_REPORTS } from './mediaInventory.js'
import { DESTROY_BATCH, RESOURCE_TYPES } from './mediaPurge.js'
import { ledgerIdOf } from './mediaRefs.js'

// The ledger's own collections name every file, used or not, so they prove
// nothing about use and are not searched.
export const LEDGER_COLLECTIONS = [MEDIA_ASSETS, MEDIA_USAGE, MEDIA_RATES, MEDIA_REPORTS]

// A file signUpload named. Cloudinary keeps the extension of the uploaded
// file on a raw one (`encrypted.dat`), so the account holds `….dat` where the
// ledger and `mediaRefs` say the id without it.
const SIGNED_ID = /^(kaydo\/(?:public\/)?[A-Za-z0-9_-]{1,100}\/([0-9a-f]{32}))(?:\.[A-Za-z0-9]{1,10})?$/
const isKaydo = (publicId) => publicId.startsWith('kaydo/')

const authOf = ({ apiKey, secret }) => Buffer.from(`${apiKey}:${secret}`).toString('base64')

/**
 * Every file of one resource type, of every delivery type, through the Admin
 * API: up to 500 a page. Unlike cloudinaryLister, not only `kaydo/`.
 *
 * @param {{ fetch: typeof fetch, cloudName: string, apiKey: string, secret: string }} config
 */
export function cloudinaryAccountLister(config) {
  const auth = authOf(config)
  return async (resourceType, cursor) => {
    const query = new URLSearchParams({ max_results: '500' })
    if (cursor) query.set('next_cursor', cursor)
    const response = await config.fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/resources/${encodeURIComponent(resourceType)}?${query}`,
      { headers: { Authorization: `Basic ${auth}` } },
    )
    if (!response.ok) throw new Error(`Cloudinary refused the listing (${response.status})`)
    const body = await response.json()
    return { resources: Array.isArray(body?.resources) ? body.resources : [], next: body?.next_cursor || undefined }
  }
}

/**
 * Deleting files of one resource and delivery type, a hundred at a time. A
 * file Cloudinary no longer has counts as gone, as in cloudinaryDestroyer.
 *
 * @returns {(resourceType: string, type: string, publicIds: string[]) => Promise<Set<string>>}
 */
export function cloudinaryTypedDestroyer(config) {
  const auth = authOf(config)
  return async (resourceType, type, publicIds) => {
    const query = new URLSearchParams()
    for (const id of publicIds) query.append('public_ids[]', id)
    const response = await config.fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/resources/${encodeURIComponent(resourceType)}/${encodeURIComponent(type)}?${query}`,
      { method: 'DELETE', headers: { Authorization: `Basic ${auth}` } },
    )
    if (!response.ok) throw new Error(`Cloudinary refused the delete (${response.status})`)
    const body = await response.json()
    const gone = new Set()
    for (const [id, result] of Object.entries(body?.deleted ?? {})) {
      if (result === 'deleted' || result === 'not_found') gone.add(id)
    }
    return gone
  }
}

/** Every string in a document, at any depth, into `out`. */
export function stringsIn(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, out)
  else if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, item] of Object.entries(value)) {
      out.push(key)
      stringsIn(item, out)
    }
  }
  return out
}

async function ledgerEntry(db, id) {
  if (!id) return null
  const snap = await db.collection(MEDIA_ASSETS).doc(id).get()
  return snap.exists ? { id, ...snap.data() } : null
}

const hasRefs = (entry) => Array.isArray(entry?.refs) && entry.refs.length > 0

/** The verdict on one file, and why. */
async function judge(db, resource, named) {
  const { publicId, resourceType, type } = resource
  if (named) return { verdict: 'in-use', reason: 'named by a document' }
  if (!isKaydo(publicId)) return { verdict: 'outside', reason: 'outside kaydo/' }
  if (type !== 'upload') return { verdict: 'review', reason: `delivery type ${type}` }

  const signed = SIGNED_ID.exec(publicId)
  if (signed) {
    const entry = await ledgerEntry(db, signed[2])
    if (!entry || (entry.publicId !== publicId && entry.publicId !== signed[1])) {
      return { verdict: 'review', reason: 'signed, not in the ledger' }
    }
    if (entry.resourceType !== resourceType) return { verdict: 'review', reason: 'stored as another kind than signed' }
    if (entry.state === 'attached' || hasRefs(entry)) return { verdict: 'in-use', reason: 'ledger: attached' }
    return { verdict: 'managed', reason: `ledger: ${entry.state}` }
  }

  const ledgerId = ledgerIdOf(`legacy:${resourceType}/${publicId}`)
  if (!ledgerId) return { verdict: 'orphan', reason: 'old file, id of no known shape' }
  const entry = await ledgerEntry(db, ledgerId)
  if (!entry) return { verdict: 'orphan', reason: 'old file, unclaimed' }
  if (entry.state === 'attached' || hasRefs(entry)) return { verdict: 'in-use', reason: 'ledger: attached' }
  if (entry.state === 'unused') return { verdict: 'orphan', reason: 'old file, unused', ledgerId }
  return { verdict: 'review', reason: `ledger: ${entry.state}` }
}

/**
 * Judge every file in the account.
 *
 * @param {object} deps
 * @param {any} deps.db  Firestore (Admin SDK), for the ledger and the families
 * @param {(resourceType: string, cursor?: string) => Promise<{ resources: any[], next?: string }>} deps.list
 * @param {() => AsyncIterable<any>|Iterable<any>} deps.documents  the data of every document outside the ledger
 */
export async function classifyAccount({ db, list, documents }) {
  const texts = []
  let documentCount = 0
  for await (const data of documents()) {
    documentCount++
    stringsIn(data, texts)
  }
  // One string to search, with a separator no public id contains, so an id
  // cannot be found across two strings.
  const haystack = texts.join('\n')

  const families = await db.collection('families').select('mediaIndexedAt').get()
  const familiesNotIndexed = families.docs.filter((d) => !d.data().mediaIndexedAt).map((d) => d.id)

  const files = []
  for (const resourceType of RESOURCE_TYPES) {
    let cursor
    do {
      const page = await list(resourceType, cursor)
      cursor = page.next
      for (const r of page.resources) {
        if (typeof r.public_id !== 'string' || !r.public_id) continue
        const resource = {
          resourceType,
          type: typeof r.type === 'string' ? r.type : 'upload',
          publicId: r.public_id,
          bytes: Number(r.bytes) || 0,
          createdAt: typeof r.created_at === 'string' ? r.created_at : '',
        }
        // A signed raw file is named without its extension in `mediaRefs`.
        const bare = SIGNED_ID.exec(r.public_id)?.[1]
        const named = haystack.includes(r.public_id) || (!!bare && haystack.includes(bare))
        files.push({ ...resource, ...(await judge(db, resource, named)) })
      }
    } while (cursor)
  }
  return { files, documentCount, familiesNotIndexed }
}

/** Counts and bytes per verdict. */
export function summarize(files) {
  const summary = {}
  for (const file of files) {
    const s = (summary[file.verdict] ??= { files: 0, bytes: 0 })
    s.files++
    s.bytes += file.bytes
  }
  return summary
}

const csvField = (value) => {
  const text = String(value ?? '')
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The verdicts as CSV, one file a line. */
export function toCsv(files) {
  const columns = ['verdict', 'reason', 'resourceType', 'type', 'publicId', 'bytes', 'createdAt']
  return [columns.join(','), ...files.map((f) => columns.map((c) => csvField(f[c])).join(','))].join('\n') + '\n'
}

const keyOf = (f) => `${f.resourceType}|${f.type}|${f.publicId}`

/**
 * Which files may be deleted: those judged deletable in two classifications,
 * one before the person confirmed and one after, so a file picked up in
 * between is kept. Refuses outright when the documents cannot be trusted to
 * say what is used.
 */
export function deletable(before, after, { outside = false } = {}) {
  for (const run of [before, after]) {
    if (run.familiesNotIndexed.length > 0) {
      throw new Error(`Not every family has indexed its media (${run.familiesNotIndexed.join(', ')}): Settings → Index your photos and videos, then run this again`)
    }
    if (run.documentCount === 0) throw new Error('No documents found: is this the right project?')
  }
  const wanted = (f) => f.verdict === 'orphan' || (outside && f.verdict === 'outside')
  const earlier = new Set(before.files.filter(wanted).map(keyOf))
  return after.files.filter((f) => wanted(f) && earlier.has(keyOf(f)))
}

/**
 * The ledger entry of a deleted old file goes, and its size leaves the
 * family's usage, as functions/mediaPurge.js does for the files it deletes.
 * One that a document picked up in the meantime is kept as `lost`.
 */
async function forgetLegacy(db, ledgerId, now) {
  const ref = db.collection(MEDIA_ASSETS).doc(ledgerId)
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) return 'gone'
    const entry = snap.data()
    if (hasRefs(entry)) {
      tx.update(ref, { state: 'lost', lostAt: new Date(now) })
      return 'raced'
    }
    const sized = typeof entry.bytes === 'number' && Number.isFinite(entry.bytes)
    let usageRef = null
    let usage = null
    if (sized && entry.familyId) {
      usageRef = db.collection(MEDIA_USAGE).doc(entry.familyId)
      const usageSnap = await tx.get(usageRef)
      usage = usageSnap.exists ? usageSnap.data() : null
    }
    tx.delete(ref)
    if (usage) {
      tx.set(usageRef, {
        ...usage,
        bytes: Math.max(0, (Number(usage.bytes) || 0) - entry.bytes),
        files: Math.max(0, (Number(usage.files) || 0) - 1),
      })
    }
    return 'forgotten'
  })
}

/**
 * Delete the given files on Cloudinary, and the ledger entries of the old
 * ones among them.
 *
 * @param {{ db: any, destroy: ReturnType<typeof cloudinaryTypedDestroyer>, files: any[], now?: () => number, log?: (line: string) => void }} deps
 */
export async function deleteFiles({ db, destroy, files, now = Date.now, log = () => {} }) {
  const stats = { deleted: 0, bytes: 0, failed: 0, raced: 0 }
  const groups = new Map()
  for (const file of files) {
    const key = `${file.resourceType}|${file.type}`
    groups.set(key, [...(groups.get(key) ?? []), file])
  }
  for (const group of groups.values()) {
    const { resourceType, type } = group[0]
    for (let i = 0; i < group.length; i += DESTROY_BATCH) {
      const batch = group.slice(i, i + DESTROY_BATCH)
      let gone
      try {
        gone = await destroy(resourceType, type, batch.map((f) => f.publicId))
      } catch (error) {
        log(`Delete failed for ${batch.length} ${resourceType}/${type} files: ${error.message}`)
        stats.failed += batch.length
        continue
      }
      for (const file of batch) {
        if (!gone.has(file.publicId)) {
          stats.failed++
          continue
        }
        stats.deleted++
        stats.bytes += file.bytes
        if (file.ledgerId && (await forgetLegacy(db, file.ledgerId, now())) === 'raced') {
          stats.raced++
          log(`Picked up by a document while it was deleted, kept as lost: ${file.publicId}`)
        }
      }
    }
  }
  return stats
}
