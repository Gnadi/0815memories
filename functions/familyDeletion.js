/**
 * Deleting a family, for good.
 *
 * The owner asks for it, and nothing happens for DELETION_GRACE_DAYS: the
 * family document carries the date (`deletion`), the app shows it to every
 * admin, and the owner can take the request back. After that a daily run
 * deletes everything the family has: its documents, its files on Cloudinary,
 * its print files, its viewer identity, the owner's account, and last the
 * family document itself.
 *
 * That is many deletes in three systems, and any of them can fail halfway. So
 * the run does not keep track of how far it got. Every step deletes "whatever
 * of this family is still there", which is safe to do twice, and a run that
 * stops — an error, Cloudinary down, out of time — is simply started again the
 * next day. A marker in `familyDeletions` says a deletion has begun: from then
 * on it cannot be taken back, and it is found again even once the family
 * document is gone.
 *
 * Files from before the media ledger in a folder every family shared are the
 * one thing left behind. Nothing proves which family uploaded one
 * (functions/mediaRefs.js), so deleting the files a family merely named would
 * let it delete another family's. Their ledger entries go; the files are
 * counted in the log for the operator. An old file in the family's own folder
 * (isOwnedLegacy) is the family's, and goes like the others.
 *
 * Nothing here imports firebase-admin or firebase-functions: Firestore, the
 * bucket, Auth, the Cloudinary call and the clock come in as arguments, so the
 * tests can stub them.
 */
import { MEDIA_ASSETS, MEDIA_RATES, MEDIA_USAGE, SIGNATURE_MARGIN_MS, SIGNATURE_VALID_MS } from './mediaSigning.js'
import { DESTROY_BATCH, destroyUnderOtherTypes } from './mediaPurge.js'
import { isOwnedLegacy } from './mediaRefs.js'
import { PRINT_FILES_PREFIX } from './printFiles.js'
import { releaseFamilySlug } from './slugs.js'
import { DEVICES, safeKey } from './viewerLogin.js'
import { FAMILY_DELETIONS } from './familyDeletionMarkers.js'

/** Mirrored by DELETION_GRACE_DAYS in src/services/familyDeletion.js, which tells the owner. */
export const DELETION_GRACE_DAYS = 14

/** One document per deletion that has begun, named after the family. Admin SDK only. */
export { FAMILY_DELETIONS }

/**
 * Every top-level collection whose documents carry a `familyId`.
 * familyDeletionCoverage.test.js reads firestore.rules and fails when a
 * collection there is in neither this list nor OTHER_COLLECTIONS: a new
 * collection has to say what happens to it when its family is deleted.
 */
export const FAMILY_COLLECTIONS = [
  'memories',
  'moments',
  'albums',
  'children',
  'journals',
  'blackbox',
  'blackboxContent',
  'scrapbooks',
  'collages',
  'highlights',
  'bestOf',
  'recipes',
  'ourYearRituals',
  'ourYearChapters',
  'ourYearEntries',
  'ourYearLetters',
  'fcmTokens',
  'feedback',
  'printReservations',
  DEVICES,
]

/** The family document's subcollections. */
export const FAMILY_SUBCOLLECTIONS = ['admins', 'invites', 'secrets']

/**
 * The collections of firestore.rules that are not in FAMILY_COLLECTIONS, each
 * with where its part of a family goes — or why it holds none.
 */
export const OTHER_COLLECTIONS = {
  families: 'the family document, deleted last',
  familyPublic: 'deleted with the family document',
  familySlugs: 'released with the family document',
  founders: 'named after the owner, counted down by one, or deleted with the owner\'s account',
  mediaAssets: 'deleted with the files they stand for',
  mediaUsage: 'named after the family, deleted',
  mediaRates: 'named after an admin, deleted for the owner; `legacy~<familyId>` counts the family\'s old-file entries, deleted',
  mediaReports: 'the operator\'s inventory, holds no family',
  rateLimits: 'the family\'s and its devices\' login counters, deleted',
  notificationsQueue: 'retired and closed',
  [FAMILY_DELETIONS]: 'the marker of this very run',
}

// Each account's count of the families it has founded (firestore.rules).
export const FOUNDERS = 'founders'

const DAY_MS = 24 * 60 * 60 * 1000
const FAMILY_ID = /^[A-Za-z0-9_-]{1,100}$/
// Documents deleted per round. Each delete fires the media trigger, so this
// also bounds how many of those start at once.
const PAGE = 200

export class DeletionError extends Error {
  /** @param {'unauthenticated'|'invalid-argument'|'permission-denied'|'failed-precondition'} code */
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const millis = (value) => {
  if (value == null) return NaN
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return Number(value)
}

/**
 * The family, if `uid` owns it. The owner is `adminUid`, the account that
 * founded the family and that the rules never let leave it — not any admin:
 * a co-admin can be invited in a minute, and this cannot be undone.
 */
async function ownedFamily(tx, db, uid, data) {
  if (!uid) throw new DeletionError('unauthenticated', 'Sign in first')
  const familyId = typeof data?.familyId === 'string' ? data.familyId : ''
  if (!FAMILY_ID.test(familyId)) throw new DeletionError('invalid-argument', 'No family given')
  const ref = db.doc(`families/${familyId}`)
  const snap = await tx.get(ref)
  if (!snap.exists || snap.data().adminUid !== uid) {
    throw new DeletionError('permission-denied', 'Only the owner can delete the family')
  }
  return { familyId, ref, family: snap.data() }
}

/**
 * Schedule a family's deletion. Asking again changes nothing: the date stays
 * the one the owner was first told.
 *
 * @param {{ db: any, now?: () => number }} deps
 * @param {string|undefined} uid  the caller, from the verified ID token
 * @param {{ familyId?: unknown }} data
 * @returns {Promise<{ deleteAfter: string }>}
 */
export async function requestDeletion({ db, now = Date.now }, uid, data) {
  return db.runTransaction(async (tx) => {
    const { ref, family } = await ownedFamily(tx, db, uid, data)
    const scheduled = millis(family.deletion?.deleteAfter)
    if (Number.isFinite(scheduled)) return { deleteAfter: new Date(scheduled).toISOString() }

    const requestedAt = new Date(now())
    const deleteAfter = new Date(requestedAt.getTime() + DELETION_GRACE_DAYS * DAY_MS)
    tx.update(ref, { deletion: { requestedBy: uid, requestedAt, deleteAfter } })
    return { deleteAfter: deleteAfter.toISOString() }
  })
}

/**
 * Take a scheduled deletion back. Refused once the deletion has begun: part of
 * the family is gone by then, and what is left must not look kept.
 *
 * @param {{ db: any }} deps
 * @param {string|undefined} uid
 * @param {{ familyId?: unknown }} data
 */
export async function cancelDeletion({ db }, uid, data) {
  return db.runTransaction(async (tx) => {
    const { familyId, ref } = await ownedFamily(tx, db, uid, data)
    const marker = await tx.get(db.collection(FAMILY_DELETIONS).doc(familyId))
    if (marker.exists) throw new DeletionError('failed-precondition', 'The deletion has already begun')
    // null rather than a removed field, so the rules can compare it and this
    // module needs no FieldValue.
    tx.update(ref, { deletion: null })
    return { ok: true }
  })
}

/**
 * The families to delete in this run: the ones whose date has come, and the
 * ones an earlier run began and did not finish.
 */
export async function familiesToDelete(db, now) {
  const [due, begun] = await Promise.all([
    db.collection('families').where('deletion.deleteAfter', '<=', new Date(now)).get(),
    db.collection(FAMILY_DELETIONS).get(),
  ])
  return [...new Set([...begun.docs.map((d) => d.id), ...due.docs.map((d) => d.id)])]
}

/**
 * The deadline of one family in the daily run: an equal share of the time
 * left. Without it the families already begun, which come first, could take
 * the whole run day after day — one with tens of thousands of files does —
 * while families that fell due after it wait. A share a family leaves unused
 * goes to the ones after it. Null once the run is out of time.
 *
 * @param {number} now
 * @param {number} runDeadline
 * @param {number} familiesLeft  this family and the ones after it
 */
export function familyDeadline(now, runDeadline, familiesLeft) {
  const left = runDeadline - now
  if (left <= 0) return null
  return now + left / Math.max(1, familiesLeft)
}

/** Delete every document a query finds, a page at a time. False when time ran out first. */
async function deleteAll(query, outOfTime, each) {
  for (;;) {
    if (outOfTime()) return false
    const page = await query.limit(PAGE).get()
    if (page.docs.length === 0) return true
    if (each) await Promise.all(page.docs.map(each))
    await Promise.all(page.docs.map((snap) => snap.ref.delete()))
  }
}

async function deleteFamilyDocuments(db, familyId, outOfTime, stats) {
  for (const name of FAMILY_COLLECTIONS) {
    const done = await deleteAll(
      db.collection(name).where('familyId', '==', familyId),
      outOfTime,
      async (snap) => {
        stats.documents++
        // A remembered device has a login counter of its own.
        if (name === DEVICES) await db.doc(`rateLimits/viewerDevice__${snap.id}`).delete()
      },
    )
    if (!done) return false
  }
  return true
}

/**
 * Destroy the family's files and forget them. A ledger entry leaves only once
 * Cloudinary has confirmed its file is gone, so a refused delete is tried
 * again by the next run rather than forgotten.
 *
 * Two more reasons an entry stays. A `pending` entry younger than a signature
 * stays valid may still get its file: signUpload refuses a family whose
 * deletion is due, but a signature issued just before can be used for another
 * hour, and a file uploaded after its entry is gone could never be traced to
 * the family. Waiting a day for those is simpler than tracking each one, and
 * the next run finds them old. And a file also stored under another resource
 * type (mediaPurge.js) counts as refused until those are gone as well.
 *
 * The state of an entry does not matter otherwise. One the daily clean-up has
 * reserved (`deleting`) or begun to destroy (`destroying`) is destroyed here
 * like any other, and so is a `lost` one, whose file Cloudinary will report as
 * not found, which counts as gone. The entry is deleted either way, so the
 * clean-up that finds it missing treats it as done, and it is counted once.
 */
async function deleteFamilyMedia(db, familyId, destroy, outOfTime, stats, now) {
  const assets = db.collection(MEDIA_ASSETS).where('familyId', '==', familyId)
  for (;;) {
    if (outOfTime()) return false
    const page = await assets.limit(PAGE).get()
    if (page.docs.length === 0) return true

    const byType = new Map()
    const forget = []
    let refused = 0
    let young = 0
    for (const snap of page.docs) {
      const entry = snap.data()
      if (entry.state === 'pending' && !entry.legacy && millis(entry.createdAt) > now() - SIGNATURE_VALID_MS - SIGNATURE_MARGIN_MS) {
        young++
        continue
      }
      const shared = entry.legacy && !isOwnedLegacy(entry)
      if (shared || typeof entry.publicId !== 'string' || !entry.resourceType) {
        if (shared) stats.legacyFilesKept++
        forget.push(snap)
        continue
      }
      const list = byType.get(entry.resourceType) ?? []
      list.push({ snap, publicId: entry.publicId })
      byType.set(entry.resourceType, list)
    }

    for (const [resourceType, entries] of byType) {
      if (!destroy) {
        refused += entries.length
        continue
      }
      for (let i = 0; i < entries.length; i += DESTROY_BATCH) {
        const batch = entries.slice(i, i + DESTROY_BATCH)
        const gone = await destroy(resourceType, batch.map((entry) => entry.publicId))
        // A signature can be used once per resource type (mediaPurge.js). Once
        // the entry is deleted nothing says whose the other files are, so an
        // entry stays until they are gone too.
        const uncleared = await destroyUnderOtherTypes(destroy, resourceType, batch.map((entry) => entry.publicId).filter((id) => gone.has(id)))
        for (const entry of batch) {
          if (gone.has(entry.publicId) && !uncleared.has(entry.publicId)) forget.push(entry.snap)
          else refused++
        }
      }
    }

    await Promise.all(forget.map((snap) => snap.ref.delete()))
    stats.files += forget.length
    // The refused and the young ones would come back as the next page, for ever.
    stats.filesRefused += refused
    stats.filesPending += young
    if (refused > 0 || young > 0) return false
  }
}

async function deletePrintFiles(bucket, familyId, stats) {
  const [files] = await bucket.getFiles({ prefix: `${PRINT_FILES_PREFIX}${familyId}/` })
  await Promise.all(files.map((file) => file.delete()))
  stats.printFiles += files.length
}

const isMissingUser = (error) => error?.code === 'auth/user-not-found'

/**
 * The family no longer counts towards the families its owner may found
 * (firestore.rules, foundingCounted). Once per deletion: the marker remembers
 * it, so a run that stops after this and starts again does not count it off
 * twice.
 */
async function releaseFounding(db, markerRef, ownerUid) {
  const founderRef = db.collection(FOUNDERS).doc(ownerUid)
  await db.runTransaction(async (tx) => {
    const [marker, founder] = await Promise.all([tx.get(markerRef), tx.get(founderRef)])
    if (!marker.exists || marker.data().foundingReleased) return
    if (founder.exists) {
      const count = Math.max(0, (Number(founder.data().count) || 0) - 1)
      tx.set(founderRef, { ...founder.data(), count })
    }
    tx.set(markerRef, { ...marker.data(), foundingReleased: true })
  })
}

/**
 * Delete the owner's account, unless it is an admin of another family: the
 * account is how they sign in there. The co-admins keep theirs. They did not
 * ask for this, and syncAdminClaims takes their claim when the family
 * document goes.
 */
async function deleteAccounts(db, auth, familyId, ownerUid, markerRef, stats) {
  await auth.deleteUser(`viewer:${familyId}`).catch((error) => {
    if (!isMissingUser(error)) throw error
  })
  if (!ownerUid) return
  await releaseFounding(db, markerRef, ownerUid)
  const others = await db.collection('families').where('adminUids', 'array-contains', ownerUid).limit(1).get()
  if (others.docs.length > 0) return
  await db.collection(MEDIA_RATES).doc(ownerUid).delete()
  await auth.deleteUser(ownerUid).then(
    () => { stats.ownerAccountDeleted = true },
    (error) => {
      if (!isMissingUser(error)) throw error
    },
  )
  // After the account, not before: an account whose deletion failed keeps
  // its count, or it could found three families more.
  await db.collection(FOUNDERS).doc(ownerUid).delete()
}

/**
 * Delete one family, or as much of it as this run gets to.
 *
 * @param {object} deps
 * @param {any} deps.db
 * @param {{ getFiles: (options: object) => Promise<[Array<{ delete: () => Promise<unknown> }>]> }} deps.bucket
 * @param {{ deleteUser: (uid: string) => Promise<unknown> }} deps.auth
 * @param {((resourceType: string, publicIds: string[]) => Promise<Set<string>>)|null} deps.destroy
 *   cloudinaryDestroyer, or null when Cloudinary is not configured
 * @param {() => number} [deps.now]
 * @param {number} [deps.deadline]  stop starting new work after this time
 * @param {string} familyId
 * @returns {Promise<{ outcome: 'deleted'|'incomplete'|'not-due', documents: number, files: number, filesRefused: number, filesPending: number, legacyFilesKept: number, printFiles: number, ownerAccountDeleted: boolean }>}
 */
export async function deleteFamily(deps, familyId) {
  const { db, bucket, auth, destroy, now = Date.now, deadline = Infinity } = deps
  const stats = { outcome: 'incomplete', documents: 0, files: 0, filesRefused: 0, filesPending: 0, legacyFilesKept: 0, printFiles: 0, ownerAccountDeleted: false }
  const outOfTime = () => now() > deadline

  const familyRef = db.doc(`families/${familyId}`)
  const markerRef = db.collection(FAMILY_DELETIONS).doc(familyId)

  // Out of time before anything began: no marker, which would make the
  // deletion irrevocable, for a family nothing is then deleted of.
  if (outOfTime()) return { ...stats, outcome: 'not-started' }

  // Begin, or pick up where an earlier run stopped. Decided in a transaction
  // with the family document, so a request taken back in this very moment
  // either wins — nothing begins — or finds the marker and is refused.
  const marker = await db.runTransaction(async (tx) => {
    const [existing, family] = await Promise.all([tx.get(markerRef), tx.get(familyRef)])
    if (existing.exists) return existing.data()
    const due = family.exists && millis(family.data().deletion?.deleteAfter) <= now()
    if (!due) return null
    // The owner and the address are needed after the family document is gone.
    const begun = {
      ownerUid: family.data().adminUid ?? null,
      familySlug: family.data().familySlug ?? null,
      startedAt: new Date(now()),
    }
    tx.set(markerRef, begun)
    return begun
  })
  if (!marker) return { ...stats, outcome: 'not-due' }

  if (!(await deleteFamilyDocuments(db, familyId, outOfTime, stats))) return stats
  if (!(await deleteFamilyMedia(db, familyId, destroy, outOfTime, stats, now))) return stats
  await deletePrintFiles(bucket, familyId, stats)

  for (const name of FAMILY_SUBCOLLECTIONS) {
    if (!(await deleteAll(db.collection(`families/${familyId}/${name}`), outOfTime))) return stats
  }
  await db.collection(MEDIA_USAGE).doc(familyId).delete()
  await db.collection(MEDIA_RATES).doc(`legacy~${familyId}`).delete()
  await db.doc(`rateLimits/${safeKey('viewerLogin', familyId)}`).delete()

  // The family document last: until it goes, the rules still know the family,
  // and its admins can see that the deletion is under way. The mirror and the
  // address are removed here as well as by mirrorFamilyPublic, whose own
  // attempt is not retried.
  await familyRef.delete()
  await db.doc(`familyPublic/${familyId}`).delete()
  await releaseFamilySlug(db, familyId, marker.familySlug)

  // With the family document gone the rules refuse every write, so this
  // catches what an admin's open tab saved while the run was going.
  if (!(await deleteFamilyDocuments(db, familyId, outOfTime, stats))) return stats

  await deleteAccounts(db, auth, familyId, marker.ownerUid, markerRef, stats)
  await markerRef.delete()
  return { ...stats, outcome: 'deleted' }
}
