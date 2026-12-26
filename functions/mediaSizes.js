/**
 * The sizes of uploaded files, asked of Cloudinary once a day.
 *
 * signUpload records a file before it exists, so the ledger cannot know its
 * size, and the storage quota counts every such file at the most a file can
 * weigh (checkQuota in functions/mediaSigning.js). This puts the real size in:
 * it lists the ledger entries still without one, asks Cloudinary's Admin API
 * for those files, a hundred at a time, and writes each size onto its entry and
 * into its family's usage, where it replaces the estimate.
 *
 * It replaced a notification Cloudinary sent after each upload. That needed a
 * public endpoint and agreement between two signatures, and it is a day's
 * delay that costs nothing here, because the quota never relied on it.
 *
 * A file Cloudinary does not have yet is left as it is: its upload may still
 * be running. Once a day has passed it never will be, because Cloudinary
 * accepts a signature for an hour; if the file is not under another resource
 * type either, its entry gets a size of 0 and `absent: true`. Such entries
 * used to keep their estimate until the clean-up removed them, and as long as
 * the clean-up only reports, that was forever: every abandoned upload held
 * the most a file can weigh against its family's space.
 *
 * Nothing here imports firebase-admin or firebase-functions: Firestore and the
 * Cloudinary call come in as arguments, so the tests can stub them.
 */
import { MEDIA_ASSETS, MEDIA_USAGE } from './mediaSigning.js'
import { RESOURCE_TYPES } from './mediaPurge.js'

// Cloudinary's Admin API takes at most a hundred public ids per call.
export const LOOKUP_BATCH = 100

// Entries read at a time. A run reads page after page until none is left or
// its deadline passes. It used to read one page and stop, so with more than a
// thousand uploads a day across all families the backlog grew without end,
// and every family's estimate with it, until uploads were refused for space
// that was free.
export const SIZE_PAGE = 1000

// When a file Cloudinary does not have will never come: a signature is good
// for an hour, so after a day the upload cannot happen any more.
export const ABSENT_AFTER_MS = 24 * 60 * 60 * 1000

const millis = (value) => {
  if (value == null) return null
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return typeof value === 'number' ? value : null
}

/**
 * Looking files up on Cloudinary by public id.
 *
 * @param {{ fetch: typeof fetch, cloudName: string, apiKey: string, secret: string }} config
 * @returns {(resourceType: string, publicIds: string[]) => Promise<Map<string, number>>} the size of each file found
 */
export function cloudinarySizer({ fetch, cloudName, apiKey, secret }) {
  const auth = Buffer.from(`${apiKey}:${secret}`).toString('base64')
  return async (resourceType, publicIds) => {
    const query = new URLSearchParams({ max_results: String(LOOKUP_BATCH) })
    for (const id of publicIds) query.append('public_ids[]', id)
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/${encodeURIComponent(resourceType)}/upload?${query}`,
      { headers: { Authorization: `Basic ${auth}` } },
    )
    if (!response.ok) throw new Error(`Cloudinary refused the lookup (${response.status})`)
    const body = await response.json()
    const sizes = new Map()
    for (const resource of Array.isArray(body?.resources) ? body.resources : []) {
      const bytes = Number(resource?.bytes)
      if (typeof resource?.public_id === 'string' && Number.isFinite(bytes) && bytes >= 0) {
        sizes.set(resource.public_id, bytes)
      }
    }
    return sizes
  }
}

/**
 * Put one file's size on its entry and into its family's usage, where it
 * takes the place of the estimate. Only while the entry still has no size, so
 * a file is counted once however often it is looked up.
 */
async function recordSize(db, id, bytes, extra = {}) {
  const ref = db.collection(MEDIA_ASSETS).doc(id)
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const entry = snap.exists ? snap.data() : null
    if (!entry || entry.bytes !== null || !entry.familyId) return false

    const usageRef = db.collection(MEDIA_USAGE).doc(entry.familyId)
    const usage = await tx.get(usageRef)
    const current = usage.exists ? usage.data() : {}

    tx.update(ref, { bytes, ...extra })
    tx.set(usageRef, {
      bytes: (Number(current.bytes) || 0) + bytes,
      files: (Number(current.files) || 0) + 1,
      unsized: Math.max(0, (Number(current.unsized) || 0) - 1),
    })
    return true
  })
}

function byResourceType(entries) {
  const byType = new Map()
  for (const entry of entries) {
    if (typeof entry.publicId !== 'string' || !entry.resourceType) continue
    const list = byType.get(entry.resourceType) ?? []
    list.push(entry)
    byType.set(entry.resourceType, list)
  }
  return byType
}

/**
 * Look a page of entries up and record what was found. Returns the entries
 * Cloudinary does not have under their own type.
 */
async function sizePage(db, lookup, entries, stats) {
  const notFound = []
  for (const [resourceType, list] of byResourceType(entries)) {
    for (let i = 0; i < list.length; i += LOOKUP_BATCH) {
      const batch = list.slice(i, i + LOOKUP_BATCH)
      let sizes
      try {
        sizes = await lookup(resourceType, batch.map((entry) => entry.publicId))
      } catch (error) {
        // Nothing changed, so the next run asks again.
        console.error('[media] size lookup failed', error)
        stats.failed += batch.length
        continue
      }
      for (const entry of batch) {
        if (!sizes.has(entry.publicId)) {
          notFound.push(entry)
          continue
        }
        if (await recordSize(db, entry.id, sizes.get(entry.publicId))) stats.recorded++
      }
    }
  }
  return notFound
}

/**
 * Entries whose upload can no longer happen: looked for under the other
 * resource types (the type is not part of the signature), and recorded with
 * the size found there, or as absent.
 */
async function settleAbsent(db, lookup, entries, stats) {
  for (const [resourceType, list] of byResourceType(entries)) {
    for (let i = 0; i < list.length; i += LOOKUP_BATCH) {
      const batch = list.slice(i, i + LOOKUP_BATCH)
      const ids = batch.map((entry) => entry.publicId)
      const found = new Map()
      try {
        for (const other of RESOURCE_TYPES) {
          if (other === resourceType) continue
          for (const [id, bytes] of await lookup(other, ids)) found.set(id, bytes)
        }
      } catch (error) {
        console.error('[media] size lookup failed', error)
        stats.failed += batch.length
        continue
      }
      for (const entry of batch) {
        if (found.has(entry.publicId)) {
          if (await recordSize(db, entry.id, found.get(entry.publicId))) stats.recorded++
        } else if (await recordSize(db, entry.id, 0, { absent: true })) {
          stats.absent++
        }
      }
    }
  }
}

/**
 * One run: the entries still without a size, page after page until none is
 * left or `deadline` has passed, looked up and recorded.
 *
 * @param {{ db: any, lookup: ReturnType<typeof cloudinarySizer>, now?: () => number, deadline?: number }} deps
 * @returns {Promise<{ unsized: number, recorded: number, missing: number, absent: number, failed: number, more: boolean }>}
 *   `more` is true when the deadline stopped the run before the last page
 */
export async function syncMediaSizes({ db, lookup, now = Date.now, deadline = Infinity }) {
  const stats = { unsized: 0, recorded: 0, missing: 0, absent: 0, failed: 0, more: false }
  const base = db.collection(MEDIA_ASSETS).where('bytes', '==', null)
  let last = null
  for (;;) {
    if (now() > deadline) {
      stats.more = true
      break
    }
    // Ordered by document id, which an equality filter is anyway, so the
    // cursor moves past entries this run has sized as well as those it has not.
    const snapshot = await (last ? base.startAfter(last) : base).limit(SIZE_PAGE).get()
    if (snapshot.docs.length === 0) break
    last = snapshot.docs[snapshot.docs.length - 1]
    const entries = snapshot.docs.map((snap) => ({ id: snap.id, ...snap.data() }))
    stats.unsized += entries.length

    const notFound = await sizePage(db, lookup, entries, stats)
    const cutoff = now() - ABSENT_AFTER_MS
    const absent = notFound.filter((entry) => {
      const created = millis(entry.createdAt)
      return created != null && created <= cutoff
    })
    stats.missing += notFound.length - absent.length
    await settleAbsent(db, lookup, absent, stats)

    if (snapshot.docs.length < SIZE_PAGE) break
  }
  return stats
}
