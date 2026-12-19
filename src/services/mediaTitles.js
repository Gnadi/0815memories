/**
 * The titles of videos and voice memos, kept inside the media lists of memories,
 * moments, journal entries and capsules.
 *
 * They were stored in clear next to encrypted text, and a voice memo uploaded
 * from a file is titled with the file's name — "Emma first words", say. Each
 * item that holds an encrypted title says so itself, with `titleEncrypted`,
 * rather than its document: a list is often written on its own, and an item
 * from before stays readable as it is until it is written again or encrypted
 * in an admin's browser (services/legacyTextEncryption.js).
 *
 * firestore.rules cannot look inside a list, so unlike the fields of a document
 * nothing on the server refuses a title in clear. Every write goes through
 * encryptMediaTitles for that reason.
 */
import { decryptFields, encryptFields } from '../utils/encryption'

const encryptable = (item) =>
  item != null && typeof item === 'object' && typeof item.title === 'string' && item.titleEncrypted !== true

/** Is any title of these lists still in clear? */
export function hasMediaTitlesInClear(...lists) {
  return lists.some((items) => Array.isArray(items) && items.some(encryptable))
}

/**
 * The list with every title encrypted and marked. An item already marked is
 * left as it is, so a list read from the store and written back unchanged is
 * not encrypted twice. Without a key this throws as every write does, except in
 * the demo, where nothing is encrypted and nothing is marked.
 */
export async function encryptMediaTitles(key, items) {
  if (!Array.isArray(items)) return items
  return Promise.all(items.map(async (item) => {
    if (!encryptable(item)) return item
    const encrypted = await encryptFields(key, item, ['title'])
    return key ? { ...encrypted, titleEncrypted: true } : encrypted
  }))
}

/**
 * The list as the app shows it: marked titles decrypted and the mark taken off,
 * which is what lets encryptMediaTitles encrypt a title the person edited.
 */
export async function decryptMediaTitles(key, items) {
  if (!key || !Array.isArray(items)) return items
  return Promise.all(items.map(async (item) => {
    if (item?.titleEncrypted !== true) return item
    const { titleEncrypted: _mark, ...decrypted } = await decryptFields(key, item, ['title'])
    return decrypted
  }))
}

/** encryptMediaTitles for the named lists of a document; absent ones stay absent. */
export async function encryptMediaTitleFields(key, data, fields) {
  const result = { ...data }
  await Promise.all(fields.map(async (field) => {
    if (Array.isArray(result[field])) result[field] = await encryptMediaTitles(key, result[field])
  }))
  return result
}

/** decryptMediaTitles for the named lists of a document. */
export async function decryptMediaTitleFields(key, data, fields) {
  if (!key) return data
  const result = { ...data }
  await Promise.all(fields.map(async (field) => {
    if (Array.isArray(result[field])) result[field] = await decryptMediaTitles(key, result[field])
  }))
  return result
}
