/**
 * The Vault (the Black Box): letters to the children, sealed until a date.
 *
 * A capsule is two documents.
 *
 * `blackbox/{id}` holds the metadata the sealed card is built from — title,
 * trigger, unlock date — and admins can read it whenever; viewers once the
 * date has passed. `blackboxContent/{id}` holds the letter, and
 * firestore.rules hands it to nobody before the date. The
 * seal is enforced by the database, not by isUnlocked() in hooks/useBlackBox.js.
 *
 * The split is forced by the query: `blackbox` is listed by familyId, and one
 * denied document fails a whole list listener, so the time condition cannot live
 * on the document the page lists.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from '../config/firestore'
import { auth, db } from '../config/firebase'
import { decryptFields, encryptFields } from '../utils/encryption'
import { devError } from '../utils/devLog'
import { subscribeDecrypted } from './decrypted'
import { decryptMediaTitles, encryptMediaTitles } from './mediaTitles'
import { mediaRefsForCreate, mediaRefsForUpdate } from './mediaRefs'

const BLACKBOX = 'blackbox'
const BLACKBOX_CONTENT = 'blackboxContent'

// Encrypted on the metadata document.
export const METADATA_ENCRYPTED_FIELDS = ['title']

// Encrypted on the content document.
export const CONTENT_ENCRYPTED_FIELDS = ['message']

/** The payload, which lives on the content document. */
function splitCapsule(box) {
  const { message, photos, photoThumbs, videos, voiceNote, ...metadata } = box
  return {
    metadata,
    content: {
      message: message ?? '',
      photos: photos ?? [],
      photoThumbs: photoThumbs ?? [],
      videos: videos ?? [],
      voiceNote: voiceNote ?? null,
    },
  }
}

export function decryptBoxMetadata(key, data) {
  return decryptFields(key, data, METADATA_ENCRYPTED_FIELDS)
}

// The titles of its videos and of its voice note, each marked on its own
// (services/mediaTitles.js). The voice note is a single item, not a list.
async function encryptContentTitles(key, content) {
  const [videos, [voiceNote]] = await Promise.all([
    encryptMediaTitles(key, content.videos),
    encryptMediaTitles(key, [content.voiceNote]),
  ])
  return { ...content, videos, voiceNote }
}

export async function decryptBoxContent(key, data) {
  const result = await decryptFields(key, data, CONTENT_ENCRYPTED_FIELDS)
  if (!key) return result
  const [videos, [voiceNote]] = await Promise.all([
    decryptMediaTitles(key, result.videos),
    decryptMediaTitles(key, [result.voiceNote]),
  ])
  return { ...result, videos, voiceNote }
}

/** The family's capsules, newest first: their metadata, never their letters. */
export function subscribeBoxes(familyId, key, onData, onError) {
  return subscribeDecrypted(
    query(collection(db, BLACKBOX), where('familyId', '==', familyId), orderBy('createdAt', 'desc')),
    (docs) => Promise.all(docs.map((d) => decryptBoxMetadata(key, d))),
    onData,
    onError,
  )
}

/**
 * The capsules that have opened, most recently opened first: what a viewer
 * sees. The rules let a viewer read a capsule only once its date has passed,
 * and a list query must not touch one it may not read, so the date is part of
 * the query. A capsule that opens while the page is open shows on the next
 * visit.
 */
export function subscribeOpenBoxes(familyId, key, onData, onError) {
  return subscribeDecrypted(
    query(
      collection(db, BLACKBOX),
      where('familyId', '==', familyId),
      where('unlockDate', '<=', Timestamp.now()),
      orderBy('unlockDate', 'desc'),
    ),
    (docs) => Promise.all(docs.map((d) => decryptBoxMetadata(key, d))),
    onData,
    onError,
  )
}

export async function addBox(familyId, key, box) {
  const { metadata, content } = splitCapsule(box)

  // warnMissing: the create page builds the whole document, so a field in the
  // list that isn't in the object means one of the two is wrong. That is the
  // exact mistake that kept these capsules in plaintext.
  const [encryptedMetadata, encryptedContent] = await Promise.all([
    encryptFields(key, metadata, ['title'], { warnMissing: true }),
    encryptFields(key, content, CONTENT_ENCRYPTED_FIELDS, { warnMissing: true }).then((c) => encryptContentTitles(key, c)),
  ])

  // One batch, so a capsule never exists as metadata promising a letter that
  // was never written, or as an unreachable letter with no capsule.
  const ref = doc(collection(db, BLACKBOX))
  const batch = writeBatch(db)
  batch.set(ref, {
    ...encryptedMetadata,
    ...mediaRefsForCreate(metadata),
    familyId,
    // Who may check in on it: only they keep a legacy capsule closed.
    createdBy: auth?.currentUser?.uid ?? null,
    isSealed: true,
    sealedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  })
  batch.set(doc(db, BLACKBOX_CONTENT, ref.id), { ...encryptedContent, ...mediaRefsForCreate(content), familyId })
  await batch.commit()
  return ref.id
}

/**
 * Read a capsule's letter. Returns null when the rules withheld it, which for
 * a sealed capsule is the expected answer rather than an error, and when there
 * is no letter: deleteBox removes it first.
 */
export async function getBoxContent(key, box) {
  try {
    const snap = await getDoc(doc(db, BLACKBOX_CONTENT, box.id))
    return snap.exists() ? decryptBoxContent(key, snap.data()) : null
  } catch (err) {
    // A sealed capsule denies the read. Nothing to report — the caller shows
    // the sealed state, which is correct.
    devError('Black Box content read failed:', err)
    return null
  }
}

/** Move a capsule's unlock date out to `until` — see checkIn in the hook. */
export async function setUnlockDate(id, until) {
  await updateDoc(doc(db, BLACKBOX, id), {
    unlockDate: Timestamp.fromDate(until),
    lastCheckInAt: serverTimestamp(),
  })
}

export async function updateBox(key, id, updates) {
  const encrypted = await encryptFields(key, updates, METADATA_ENCRYPTED_FIELDS)
  await updateDoc(doc(db, BLACKBOX, id), { ...encrypted, ...mediaRefsForUpdate(updates) })
}

export async function deleteBox(id) {
  // Both halves, and the content first: a failure after this point leaves a
  // capsule with no letter, which the card handles. The reverse would leave an
  // orphaned letter no query would ever surface again.
  try {
    await deleteDoc(doc(db, BLACKBOX_CONTENT, id))
  } catch (err) {
    devError('Black Box content delete failed:', err)
  }
  await deleteDoc(doc(db, BLACKBOX, id))
}
