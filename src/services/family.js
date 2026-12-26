/**
 * The family document, and the public face the login page reads.
 *
 * `families/{id}` holds what the family shares rather than what it remembers:
 * its name and address, its admins, its login page's design, and the key
 * everything else is encrypted with — written once, at signup
 * (firestore.rules). None of it is encrypted itself. Only the family can read
 * it; the login page, before anyone has signed in, reads `familyPublic/{id}`,
 * which the mirrorFamilyPublic function copies from a fixed allowlist.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from '../config/firestore'
import { db } from '../config/firebase'
import { mediaRefsForMerge } from './mediaRefs'
import { isReservedSlug } from '../utils/familySlug'
import { MAX_FOUNDED_FAMILIES } from '../constants/families'

const FAMILIES = 'families'
const FAMILY_PUBLIC = 'familyPublic'

/**
 * The family document, live: `onData` gets its fields — encryption key
 * included, undecoded — or null while it does not exist.
 */
export function subscribeFamily(familyId, onData, onError) {
  return onSnapshot(
    doc(db, FAMILIES, familyId),
    (snap) => onData(snap.exists() ? snap.data() : null),
    onError,
  )
}

/** The family document's fields, or null. */
export async function getFamily(familyId) {
  const snap = await getDoc(doc(db, FAMILIES, familyId))
  return snap.exists() ? snap.data() : null
}

/** Merges `fields` into the family document: its name, address, card style, login page. */
export async function updateFamily(familyId, fields) {
  await setDoc(doc(db, FAMILIES, familyId), { ...fields, ...mediaRefsForMerge(fields) }, { merge: true })
}

const FOUNDERS = 'founders'

/**
 * A new family, with its key: the rules refuse one without (hasEncryptionKey).
 *
 * Written in one batch with the account's count of founded families, which
 * the rules require to go up by one with it. An account at the limit gets an
 * error with the code 'too-many-families' instead.
 */
export async function createFamily({ uid, name, slug, encryptionKeyJwk }) {
  const ref = doc(collection(db, FAMILIES))
  const founderRef = doc(db, FOUNDERS, uid)
  const founder = await getDoc(founderRef)
  const count = founder.exists() ? Number(founder.data().count) || 0 : 0
  if (count >= MAX_FOUNDED_FAMILIES) {
    throw Object.assign(new Error('This account has founded as many families as it may'), { code: 'too-many-families' })
  }

  const batch = writeBatch(db)
  batch.set(ref, {
    adminUid: uid,
    adminUids: [uid],
    familyName: name,
    familySlug: slug,
    encryptionKeyJwk,
    // A new family has no shared password, so nobody else can get in yet; the
    // home page asks for one until setSharedPassword removes this.
    needsSharedPassword: true,
    createdAt: serverTimestamp(),
  })
  batch.set(founderRef, { count: count + 1, lastFamilyId: ref.id })
  await batch.commit()
  return ref.id
}

/** The families `uid` is an admin of, as `{ id, data }`. */
export async function findAdminFamilies(uid) {
  const snapshot = await getDocs(query(collection(db, FAMILIES), where('adminUids', 'array-contains', uid)))
  return snapshot.docs.map((d) => ({ id: d.id, data: d.data() }))
}

/** What the login page may know about a family before anyone signs in, or null. */
export async function getFamilyPublic(familyId) {
  const snap = await getDoc(doc(db, FAMILY_PUBLIC, familyId))
  return snap.exists() ? snap.data() : null
}

const FAMILY_SLUGS = 'familySlugs'

// What generateSlug() produces. Anything else is not an address, and would not
// be a valid document id to look up (a slash makes doc() throw).
const isSlug = (value) => typeof value === 'string' && /^[a-z0-9-]{1,100}$/.test(value)

/**
 * Look up a family by its slug.
 *
 * Two single-document reads, because familyPublic cannot be listed: the
 * registry `familySlugs/{slug}` names the family holding the address, and
 * `familyPublic/{familyId}` is its public face. A query on familyPublic would
 * hand every login-page visitor the whole customer directory. The public copy
 * is world-readable and written by a Cloud Function from a fixed allowlist, so
 * it cannot carry the encryption key or the password hash however the private
 * document grows. Callers here are unauthenticated by definition: this is the
 * login page and the signup form.
 *
 * Returns { id, ...publicFields } or null, with `movedTo` set to the family's
 * current address when `slug` is one it moved away from.
 */
export async function resolveFamilyBySlug(slug) {
  if (!db || !isSlug(slug)) return null

  const claim = await getDoc(doc(db, FAMILY_SLUGS, slug))
  const familyId = claim.exists() ? claim.data().familyId : null
  if (!familyId) return null

  const found = await getDoc(doc(db, FAMILY_PUBLIC, familyId))
  if (!found.exists()) return null
  const current = found.data().familySlug
  if (current === slug) return { id: found.id, ...found.data() }

  // An address the family moved away from stays its own for a year and leads
  // to the new one (functions/slugs.js): old links and bookmarks keep working.
  if (claim.data().retiredAt && isSlug(current)) return { id: found.id, ...found.data(), movedTo: current }

  // The mirror moves a moment after the registry on a rename; a copy that does
  // not carry the address yet is not this family's login page.
  return null
}

/**
 * The address the family is reached at, for the links it shares: the slug its
 * public copy carries, which is the one it holds in the registry. The family
 * document's familySlug is only the one asked for — a claim can lose a race to
 * another family, and the link would then lead there. `wanted` stands in while
 * there is no public copy: in the demo, and a moment after signup.
 *
 * @returns {Promise<string|null>} null when the family holds no address
 */
export async function getFamilyAddress(familyId, wanted) {
  const found = await getFamilyPublic(familyId)
  if (!found) return isSlug(wanted) ? wanted : null
  return isSlug(found.familySlug) ? found.familySlug : null
}

/**
 * The family's address once a change to `slug` has gone through, or after a
 * few seconds the address it still has. A Cloud Function claims the address
 * after the family document asks for it, and the claim can lose to another
 * family; until it is through, the old link is the one that works.
 */
export async function waitForFamilyAddress(familyId, slug, { tries = 10, interval = 1000 } = {}) {
  let address = null
  for (let i = 0; i < tries; i++) {
    address = await getFamilyAddress(familyId)
    if (address === slug) break
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
  return address
}

/**
 * Check if a slug is available (not already taken by another family).
 *
 * Runs during signup, before the account exists, so it has to work without a
 * token — hence the registry, which is readable by address. A family from
 * before the registry is not in it until its next write, so this can say
 * "free" for such an address; the mirror function refuses the claim then.
 */
export async function isSlugAvailable(slug, excludeFamilyId = null) {
  if (!db || !isSlug(slug)) return false

  const claim = await getDoc(doc(db, FAMILY_SLUGS, slug))
  // A reserved name is free for nobody new; the family already holding one
  // keeps it, which the check below allows.
  if (!claim.exists()) return !isReservedSlug(slug)

  // If we're excluding a specific family (for edits), check if the claim is that family's
  return Boolean(excludeFamilyId) && claim.data().familyId === excludeFamilyId
}
