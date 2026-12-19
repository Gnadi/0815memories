/**
 * Encrypting text that was stored in clear before December 2026: the title,
 * mood and volume of journal entries, and the titles of videos and voice memos
 * in memories, moments and journal entries.
 *
 * The same way as services/momentEncryption.js, and for the same reason: only a
 * browser holds the family key, so an admin's does it, the next time one opens
 * the app (components/admin/MomentTextEncryption.jsx). Each document is
 * encrypted in a transaction that reads it again first, and every new value is
 * decrypted again and compared before it replaces the only readable copy.
 *
 * Capsules are left out: a sealed one cannot be read until it opens, and an
 * open one's video titles are encrypted the next time it is written.
 */
import {
  collection,
  getCountFromServer,
  getDocs,
  query,
  runTransaction,
  where,
} from '../config/firestore'
import { db } from '../config/firebase'
import { decryptText } from '../utils/encryption'
import { devError } from '../utils/devLog'
import { encryptJournal, JOURNAL_MEDIA_LISTS, JOURNAL_TEXT_FIELDS } from './journals'
import { encryptMediaTitleFields, hasMediaTitlesInClear } from './mediaTitles'

const MEDIA_LISTS = ['videos', 'voiceMemos']

// Every title in clear of these lists, in order, with the list it came from.
function titlesInClear(data, lists) {
  return lists.flatMap((list) =>
    (Array.isArray(data[list]) ? data[list] : [])
      .map((item, i) => ({ list, i, item }))
      .filter(({ item }) => typeof item?.title === 'string' && item.titleEncrypted !== true)
  )
}

async function readsBack(key, pairs) {
  for (const [original, encrypted] of pairs) {
    if ((await decryptText(key, encrypted)) !== original) return false
  }
  return true
}

const readBackError = () => new Error('An encrypted value did not decrypt to its text again')

async function encryptJournalEntry(database, key, ref) {
  return runTransaction(database, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) return false
    const data = snap.data()
    if (data.textEncrypted === true) return false

    // Only what changes: the three fields, the media lists and the mark.
    // encryptJournal encrypts what it is given and marks the result; the
    // entry's content is encrypted already and is not handed to it.
    const input = {}
    for (const field of JOURNAL_TEXT_FIELDS) if (typeof data[field] === 'string') input[field] = data[field]
    for (const list of JOURNAL_MEDIA_LISTS) if (Array.isArray(data[list])) input[list] = data[list]
    const encrypted = await encryptJournal(key, input)

    const pairs = [
      ...Object.keys(input).filter((f) => JOURNAL_TEXT_FIELDS.includes(f)).map((f) => [data[f], encrypted[f]]),
      ...titlesInClear(data, JOURNAL_MEDIA_LISTS).map(({ list, i, item }) => [item.title, encrypted[list][i].title]),
    ]
    if (!(await readsBack(key, pairs))) throw readBackError()
    tx.update(ref, encrypted)
    return true
  })
}

async function encryptMediaTitlesOf(database, key, ref) {
  return runTransaction(database, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) return false
    const data = snap.data()
    const lists = MEDIA_LISTS.filter((list) => Array.isArray(data[list]))
    if (!hasMediaTitlesInClear(...lists.map((list) => data[list]))) return false

    const input = Object.fromEntries(lists.map((list) => [list, data[list]]))
    const encrypted = await encryptMediaTitleFields(key, input, lists)
    const pairs = titlesInClear(data, lists).map(({ list, i, item }) => [item.title, encrypted[list][i].title])
    if (!(await readsBack(key, pairs))) throw readBackError()
    tx.update(ref, encrypted)
    return true
  })
}

async function eachDocument(database, name, familyId, shouldStop, stats, needsWork, encrypt) {
  const snap = await getDocs(query(collection(database, name), where('familyId', '==', familyId)))
  for (const entry of snap.docs) {
    if (shouldStop()) break
    if (!needsWork(entry.data())) continue
    try {
      if (await encrypt(database, entry.ref)) stats.encrypted++
    } catch (err) {
      // The document stays as it was, readable; the next run tries again.
      stats.failed++
      devError(`Could not encrypt the text of a document in ${name}`, err)
    }
  }
}

/**
 * Encrypt every journal entry of the family that is still unmarked. Two counts
 * first, so a family whose entries are all done pays two reads, not one each.
 *
 * @returns {Promise<{ encrypted: number, failed: number }>}
 */
export async function encryptFamilyJournals(familyId, key, { shouldStop = () => false, database = db } = {}) {
  const stats = { encrypted: 0, failed: 0 }
  if (!familyId || !key) return stats
  const family = query(collection(database, 'journals'), where('familyId', '==', familyId))
  const marked = query(family, where('textEncrypted', '==', true))
  const [all, done] = await Promise.all([getCountFromServer(family), getCountFromServer(marked)])
  if (done.data().count >= all.data().count) return stats

  await eachDocument(database, 'journals', familyId, shouldStop, stats,
    (data) => data.textEncrypted !== true,
    (database, ref) => encryptJournalEntry(database, key, ref))
  return stats
}

/**
 * Encrypt the video and voice memo titles still in clear in the family's
 * memories and moments. No document says whether its lists are done, so this
 * reads them all; the caller runs it once per family and device, and every
 * write since December 2026 encrypts them anyway.
 *
 * @returns {Promise<{ encrypted: number, failed: number, stopped: boolean }>}
 */
export async function encryptFamilyMediaTitles(familyId, key, { shouldStop = () => false, database = db } = {}) {
  const stats = { encrypted: 0, failed: 0, stopped: false }
  if (!familyId || !key) return stats
  const needsWork = (data) => hasMediaTitlesInClear(...MEDIA_LISTS.map((list) => data[list]))
  const encrypt = (database, ref) => encryptMediaTitlesOf(database, key, ref)
  for (const name of ['memories', 'moments']) {
    await eachDocument(database, name, familyId, shouldStop, stats, needsWork, encrypt)
  }
  stats.stopped = shouldStop()
  return stats
}
