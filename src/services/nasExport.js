import {
  collection,
  query,
  where,
  orderBy,
  getDocs,
  doc,
  getDoc,
} from '../config/firestore'
import { db } from '../config/firebase'
import { decryptBlob } from '../utils/encryption'
import { decryptMemoryDoc } from './memories'
import { decryptMomentText } from './moments'
import { decryptKid } from './kids'
import { decryptJournal } from './journals'
import { decryptBoxContent, decryptBoxMetadata } from './blackbox'
import { decryptRecipe } from './recipes'
import { decryptScrapbook } from './scrapbooks'
import { decryptCollage } from './collages'
import { decryptHighlight } from './highlights'
import { decryptBestOf } from './bestOf'
import { decryptChapter, decryptEntry, decryptLetter, decryptRitual } from './ourYear'
import { collectRichMediaUrls } from '../utils/richText'
import { isCiphertextUrl, sniffExtension } from '../utils/mediaType'

/**
 * Recursively convert Firestore Timestamps to ISO strings.
 */
function serializeTimestamps(obj) {
  if (obj == null) return obj
  if (typeof obj !== 'object') return obj
  if (typeof obj.toDate === 'function') return obj.toDate().toISOString()
  if (Array.isArray(obj)) return obj.map(serializeTimestamps)
  const result = {}
  for (const [key, value] of Object.entries(obj)) {
    result[key] = serializeTimestamps(value)
  }
  return result
}

/**
 * Infer file extension from a URL path.
 */
function getExtensionFromUrl(url) {
  try {
    const pathname = new URL(url).pathname
    const match = pathname.match(/\.(\w{2,5})$/)
    if (match) return '.' + match[1].toLowerCase()
  } catch {
    // ignore
  }
  return ''
}

/**
 * Fetch a collection filtered by familyId.
 */
async function fetchCollection(collectionName, familyId, orderField = 'createdAt', orderDir = 'desc') {
  const q = query(
    collection(db, collectionName),
    where('familyId', '==', familyId),
    orderBy(orderField, orderDir)
  )
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ ...serializeTimestamps(d.data()), id: d.id }))
}

/**
 * A value that becomes one segment of an archive path.
 *
 * The document ID is the real one today, but a segment built from stored data
 * must not be able to hold `..` or a slash whatever a future source puts there:
 * the archive would then extract outside the export folder. Firestore IDs of
 * this app are within [A-Za-z0-9_-], so nothing legitimate changes.
 */
function pathSegment(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '_') || '_'
}

/**
 * Collect all media URLs from documents, returning { url, zipPath } entries.
 *
 * The path has no extension yet: what a file is shows only once it has been
 * downloaded and decrypted (see mediaFileName).
 */
function collectMediaUrls(data, prefix) {
  const entries = []

  function addUrl(url, docId, name) {
    if (!url || typeof url !== 'string') return
    entries.push({ url, zipPath: `media/${prefix}/${pathSegment(docId)}/${pathSegment(name)}` })
  }

  function addArrayUrls(arr, docId, fieldPrefix) {
    if (!Array.isArray(arr)) return
    arr.forEach((item, i) => {
      if (typeof item === 'string') {
        addUrl(item, docId, `${fieldPrefix}-${i}`)
      } else if (item && item.url) {
        addUrl(item.url, docId, `${fieldPrefix}-${i}`)
      }
    })
  }

  for (const doc of data) {
    switch (prefix) {
      case 'memories':
        addArrayUrls(doc.images, doc.id, 'image')
        addUrl(doc.imageUrl, doc.id, 'hero')
        addArrayUrls(doc.videos, doc.id, 'video')
        addArrayUrls(doc.voiceMemos, doc.id, 'voicememo')
        // Media living inside the rich description is not in any of the arrays
        // above; without this a backup would quietly lose it. Safe here because
        // collectMediaUrls runs after decryptCollectionData has parsed the
        // document. Originals only — thumbnails are not exported either.
        collectRichMediaUrls(doc.contentRich).forEach((m, i) =>
          addUrl(m.url, doc.id, `inline-${m.kind}-${i}`)
        )
        break
      case 'moments':
        addArrayUrls(doc.images, doc.id, 'image')
        addArrayUrls(doc.videos, doc.id, 'video')
        break
      case 'journals':
        addArrayUrls(doc.photos, doc.id, 'photo')
        addArrayUrls(doc.videos, doc.id, 'video')
        addArrayUrls(doc.voiceMemos, doc.id, 'voicememo')
        break
      case 'children':
        addUrl(doc.profilePhoto, doc.id, 'profile')
        break
      case 'recipes':
        addUrl(doc.image, doc.id, 'image')
        break
      case 'blackbox':
        addArrayUrls(doc.photos, doc.id, 'photo')
        addArrayUrls(doc.videos, doc.id, 'video')
        addUrl(doc.voiceNote?.url, doc.id, 'voicenote')
        break
      // The next three keep their photos inside an encrypted JSON blob, which
      // decryptCollectionData has already parsed by the time this runs.
      case 'scrapbooks':
        // pages[].elements[] — photo elements carry `url`, empty slots do not.
        // The page index is part of the name: every page counts its photos
        // from zero, so without it the first photo of each page landed on the
        // same path and the archive kept only one of them.
        for (const [p, page] of (doc.pages ?? []).entries()) {
          addArrayUrls(page?.elements?.filter((el) => el?.url), doc.id, `page-${p}-photo`)
        }
        break
      case 'collages':
        addArrayUrls(doc.doc?.slots?.filter((s) => s?.url), doc.id, 'photo')
        break
      case 'highlights':
        // Originals only, as everywhere else — `thumbUrl` is a derivative.
        addArrayUrls(doc.doc?.shots?.filter((s) => s?.url), doc.id, 'shot')
        break
      case 'ourYearChapters':
        // keepsakes: one photo per chapter, alongside song, quote and moment.
        // It is `photoUrl` (emptyKeepsakes in utils/ourYear.js); this looked
        // for a `url` inside each keepsake instead and never found one.
        addUrl(doc.keepsakes?.photoUrl, doc.id, 'keepsake')
        break
    }
  }

  return entries
}

/**
 * The extension a downloaded file gets, from its own first bytes.
 *
 * Every encrypted upload is a raw Cloudinary file whose public ID has no
 * extension, so the URL used to name every file of the archive `.bin`, and a
 * backup of photos nobody could open by double-clicking. The URL is asked only
 * for a plaintext file the bytes do not identify: a ciphertext URL's extension,
 * if it has one, describes the ciphertext.
 */
async function mediaExtension(blob, url) {
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  return sniffExtension(header) || (isCiphertextUrl(url) ? '' : getExtensionFromUrl(url)) || '.bin'
}

/**
 * Download media blobs with concurrency limit.
 *
 * A file that cannot be fetched or decrypted is listed in `failed`, never
 * written as it came: the archive used to keep the ciphertext of a file whose
 * decryption failed, which looks like a backed-up photo and is not one. A file
 * from before encryption is plaintext, and is kept as it is — but only when its
 * URL says it can be plaintext at all.
 */
async function downloadMedia(mediaEntries, onProgress, signal, encKey, concurrency = 4) {
  const results = []
  const failed = []
  let completed = 0
  const total = mediaEntries.length

  async function downloadOne(entry) {
    try {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const response = await fetch(entry.url, { signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      let blob = await response.blob()
      const encrypted = isCiphertextUrl(entry.url)
      if (encrypted && !encKey) throw new Error('No key to decrypt this file')
      if (encKey) {
        try {
          const buffer = await blob.arrayBuffer()
          blob = await decryptBlob(encKey, buffer, 'application/octet-stream')
        } catch (err) {
          if (encrypted) throw new Error(`Could not decrypt: ${err.message}`, { cause: err })
          // Not encrypted after all: an upload from before encryption existed.
        }
      }
      const zipPath = entry.zipPath + await mediaExtension(blob, entry.url)
      results.push({ url: entry.url, zipPath, blob })
    } catch (err) {
      if (err.name === 'AbortError') throw err
      failed.push({ url: entry.url, zipPath: entry.zipPath, error: err.message })
    } finally {
      completed++
      onProgress({ phase: 'media', current: completed, total })
    }
  }

  // Process in batches
  for (let i = 0; i < mediaEntries.length; i += concurrency) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const batch = mediaEntries.slice(i, i + concurrency)
    await Promise.all(batch.map(downloadOne))
  }

  return { results, failed }
}

/**
 * Write the archive straight into a file the person chose, chunk by chunk.
 *
 * generateAsync({ type: 'blob' }) holds the whole archive in memory once more,
 * on top of the media it is made of, and a family's years of videos ran a
 * browser tab out of memory right at the end of a long export. Where the
 * browser can write to a file, the archive goes there as it is made.
 */
async function writeZipToFile(zip, fileHandle, signal) {
  const writable = await fileHandle.createWritable()
  try {
    await new Promise((resolve, reject) => {
      const stream = zip.generateInternalStream({ type: 'uint8array', streamFiles: true })
      let writing = Promise.resolve()
      const onAbort = () => {
        stream.pause()
        reject(new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      stream.on('data', (chunk) => {
        // One chunk at a time: the next is asked for once this one is written,
        // or the chunks would pile up in memory instead of the archive.
        stream.pause()
        writing = writing.then(() => writable.write(chunk)).then(() => {
          if (!signal?.aborted) stream.resume()
        }, reject)
      })
      stream.on('error', reject)
      stream.on('end', () => {
        signal?.removeEventListener('abort', onAbort)
        writing.then(resolve, reject)
      })
      stream.resume()
    })
    await writable.close()
  } catch (err) {
    await writable.abort().catch(() => {})
    throw err
  }
}

// Each collection is decrypted by its own service, exactly as the app reads
// it. The export used to keep its own list of every area's encrypted fields,
// and the lists drifted: a child's birth time and place, and Our Year's
// occasion, went into the archive as ciphertext.
const DECRYPTORS = {
  memories: decryptMemoryDoc,
  moments: decryptMomentText,
  journals: decryptJournal,
  children: decryptKid,
  blackbox: decryptBoxMetadata,
  recipes: decryptRecipe,
  scrapbooks: decryptScrapbook,
  collages: decryptCollage,
  highlights: decryptHighlight,
  bestOf: decryptBestOf,
  ourYearRituals: decryptRitual,
  ourYearChapters: decryptChapter,
  ourYearEntries: decryptEntry,
  // A letter still sealed is only a marker here, with nothing to decrypt.
  ourYearLetters: (key, letter) => (letter.sealed ? letter : decryptLetter(key, letter)),
}

async function decryptCollectionData(data, collectionName, encryptionKey) {
  const decrypt = DECRYPTORS[collectionName]
  if (!encryptionKey || !decrypt) return data
  return Promise.all(data.map((item) => decrypt(encryptionKey, item)))
}

/**
 * The family's admins as the settings list them, for `members.json`.
 *
 * Fields are picked, not stripped: the entry also holds `viaInvite`, the token
 * of the invite that was redeemed, and a token is a credential. Anything the
 * entry may gain later stays out of the archive until it is listed here. Admins
 * can read this subcollection (firestore.rules); viewers have no entry in it.
 */
async function fetchMembers(familyId, ownerUid) {
  const snap = await getDocs(collection(db, 'families', familyId, 'admins'))
  return snap.docs.map((d) => {
    const { email, addedAt } = serializeTimestamps(d.data())
    return {
      uid: d.id,
      role: 'admin',
      owner: d.id === ownerUid,
      email: email ?? null,
      addedAt: addedAt ?? null,
    }
  })
}

/**
 * Attach each capsule's letter, now that a capsule is two documents.
 *
 * A sealed capsule's content document is unreadable by design — firestore.rules
 * withholds it until the unlock date — so it exports as metadata with `sealed:
 * true` and no letter. That is the correct behaviour rather than a gap: an
 * export must not be a way around the seal.
 */
async function attachCapsuleContents(capsules, encryptionKey) {
  return Promise.all(capsules.map(async (capsule) => {
    try {
      const snap = await getDoc(doc(db, 'blackboxContent', capsule.id))
      if (!snap.exists()) return { ...capsule, sealed: false }
      const raw = serializeTimestamps(snap.data())
      const content = await decryptBoxContent(encryptionKey, raw)
      const { familyId: _dropped, ...letter } = content
      return { ...capsule, ...letter, sealed: false }
    } catch {
      // Still sealed. Say so in the export instead of writing an empty capsule
      // that reads like data loss.
      return { ...capsule, sealed: true }
    }
  }))
}

/**
 * Everything belonging to the "Our Year" ritual the signed-in person is part of.
 *
 * Scoped to them, not to the family: these documents are readable by exactly two
 * people, and the other eleven collections are family-wide. Two consequences
 * worth stating —
 *
 *  - Entries are fetched by author. A list mixing a revealed answer with the
 *    partner's unrevealed one is denied wholesale, so asking for both would
 *    return nothing rather than half. The query also has to name the caller
 *    as a participant: a list is only allowed when its own filters prove the
 *    read rule, and the rule starts with `uid in participantUids`. Filtering
 *    by author alone was refused outright, and the whole export with it.
 *  - A letter still sealed stays sealed. Same reasoning as a capsule.
 */
async function fetchOurYear(familyId, uid, encryptionKey) {
  if (!uid) return { rituals: [], chapters: [], entries: [], letters: [] }

  const ritualSnap = await getDocs(query(
    collection(db, 'ourYearRituals'),
    where('familyId', '==', familyId),
    where('participantUids', 'array-contains', uid),
  ))
  const rituals = ritualSnap.docs
    .map((d) => ({ ...serializeTimestamps(d.data()), id: d.id }))
    .filter((r) => r.familyId === familyId)
  if (rituals.length === 0) return { rituals: [], chapters: [], entries: [], letters: [] }

  const chapterSnap = await getDocs(query(
    collection(db, 'ourYearChapters'),
    where('familyId', '==', familyId),
    where('participantUids', 'array-contains', uid),
  ))
  const ritualIds = new Set(rituals.map((r) => r.id))
  const chapters = chapterSnap.docs
    .map((d) => ({ ...serializeTimestamps(d.data()), id: d.id }))
    .filter((c) => ritualIds.has(c.ritualId))

  const entrySnap = await getDocs(query(
    collection(db, 'ourYearEntries'),
    where('familyId', '==', familyId),
    where('participantUids', 'array-contains', uid),
    where('authorUid', '==', uid),
  ))
  const chapterIds = new Set(chapters.map((c) => c.id))
  const entries = entrySnap.docs
    .map((d) => ({ ...serializeTimestamps(d.data()), id: d.id }))
    .filter((e) => chapterIds.has(e.chapterId))

  const letters = []
  for (const chapter of chapters) {
    try {
      const snap = await getDoc(doc(db, 'ourYearLetters', chapter.id))
      if (snap.exists()) letters.push({ ...serializeTimestamps(snap.data()), id: snap.id })
    } catch {
      letters.push({ id: chapter.id, chapterId: chapter.id, sealed: true })
    }
  }

  const [decRituals, decChapters, decEntries, decLetters] = await Promise.all([
    decryptCollectionData(rituals, 'ourYearRituals', encryptionKey),
    decryptCollectionData(chapters, 'ourYearChapters', encryptionKey),
    decryptCollectionData(entries, 'ourYearEntries', encryptionKey),
    decryptCollectionData(letters, 'ourYearLetters', encryptionKey),
  ])
  return { rituals: decRituals, chapters: decChapters, entries: decEntries, letters: decLetters }
}

/**
 * Run a full NAS export: fetch all data, download media, build ZIP, trigger download.
 */
export async function runNasExport({ familyId, familyName, uid, encryptionKey, onProgress, signal, fileHandle }) {
  if (!familyId || !db) throw new Error('Not authenticated')

  // Loaded on demand, while the data below is fetched: JSZip and file-saver
  // are only ever needed here, and as static imports they made every visit
  // to Settings download them.
  const libraries = Promise.all([import('jszip'), import('file-saver')])
  libraries.catch(() => {}) // awaited below; an earlier failure must not orphan it

  const rootFolder = exportFileName().replace(/\.zip$/, '')

  // Phase 1: Fetch all Firestore data
  onProgress({ phase: 'data', current: 0, total: 1 })

  const [
    memories, moments, journals, children, blackbox, recipes,
    scrapbooks, collages, highlights, bestOf, familySnap,
  ] = await Promise.all([
    fetchCollection('memories', familyId, 'date', 'desc'),
    fetchCollection('moments', familyId, 'date', 'desc'),
    fetchCollection('journals', familyId, 'date', 'desc'),
    fetchCollection('children', familyId, 'createdAt', 'asc'),
    fetchCollection('blackbox', familyId, 'createdAt', 'desc'),
    fetchCollection('recipes', familyId, 'createdAt', 'desc'),
    fetchCollection('scrapbooks', familyId, 'createdAt', 'desc'),
    fetchCollection('collages', familyId, 'createdAt', 'desc'),
    fetchCollection('highlights', familyId, 'createdAt', 'desc'),
    // All months, unlike the app's list, which stops at two years.
    fetchCollection('bestOf', familyId, 'month', 'desc'),
    getDoc(doc(db, 'families', familyId)),
  ])

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  // Decrypt text fields
  const [
    decMemories, decMoments, decJournals, decChildren, capsuleMetadata, decRecipes,
    decScrapbooks, decCollages, decHighlights, decBestOf, ourYear,
  ] = await Promise.all([
    decryptCollectionData(memories, 'memories', encryptionKey),
    decryptCollectionData(moments, 'moments', encryptionKey),
    decryptCollectionData(journals, 'journals', encryptionKey),
    decryptCollectionData(children, 'children', encryptionKey),
    decryptCollectionData(blackbox, 'blackbox', encryptionKey),
    decryptCollectionData(recipes, 'recipes', encryptionKey),
    decryptCollectionData(scrapbooks, 'scrapbooks', encryptionKey),
    decryptCollectionData(collages, 'collages', encryptionKey),
    decryptCollectionData(highlights, 'highlights', encryptionKey),
    decryptCollectionData(bestOf, 'bestOf', encryptionKey),
    fetchOurYear(familyId, uid, encryptionKey),
  ])
  const decBlackbox = await attachCapsuleContents(capsuleMetadata, encryptionKey)

  // Sanitize family doc (strip sensitive fields)
  let familyData = {}
  let ownerUid = null
  if (familySnap.exists()) {
    const raw = serializeTimestamps(familySnap.data())
    // Underscore-prefixed so the lint rule reads these as deliberately discarded
    // rather than forgotten. The family key especially must never leave here.
    const { sharedPassword: _pw, adminUid, encryptionKeyJwk: _key, ...safe } = raw
    // Kept only to mark the owner in members.json; it is not written as such.
    ownerUid = adminUid ?? null
    familyData = { id: familyId, ...safe }
  }

  const members = await fetchMembers(familyId, ownerUid)

  onProgress({ phase: 'data', current: 1, total: 1 })

  // Phase 2: Collect and download media (use original URLs for download, not decrypted text)
  // A best-of adds none: its slides show photos and clips of the month's
  // memories and moments, which are downloaded with those. Its data file keeps
  // the URLs, so they still match the media files by URL.
  const allMedia = [
    ...collectMediaUrls(decMemories, 'memories'),
    ...collectMediaUrls(decMoments, 'moments'),
    ...collectMediaUrls(decJournals, 'journals'),
    ...collectMediaUrls(decChildren, 'children'),
    ...collectMediaUrls(decRecipes, 'recipes'),
    ...collectMediaUrls(decBlackbox, 'blackbox'),
    ...collectMediaUrls(decScrapbooks, 'scrapbooks'),
    ...collectMediaUrls(decCollages, 'collages'),
    ...collectMediaUrls(decHighlights, 'highlights'),
    ...collectMediaUrls(ourYear.chapters, 'ourYearChapters'),
  ]

  // Deduplicate by URL
  const seen = new Set()
  const uniqueMedia = allMedia.filter((entry) => {
    if (seen.has(entry.url)) return false
    seen.add(entry.url)
    return true
  })

  // JSZip replaces a file written twice to one path, so two files sharing a
  // path would leave a silently incomplete backup. Better no archive at all.
  const paths = new Set()
  for (const { zipPath } of uniqueMedia) {
    if (paths.has(zipPath)) throw new Error(`Two media files would share the archive path ${zipPath}`)
    paths.add(zipPath)
  }

  let failedDownloads = []
  let mediaResults = []

  if (uniqueMedia.length > 0) {
    onProgress({ phase: 'media', current: 0, total: uniqueMedia.length })
    const result = await downloadMedia(uniqueMedia, onProgress, signal, encryptionKey)
    mediaResults = result.results
    failedDownloads = result.failed
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  // Phase 3: Build ZIP
  onProgress({ phase: 'zip', current: 0, total: 1 })

  // file-saver is CommonJS whose export *is* the function. Rolldown's interop
  // happens to name it `saveAs` as well; Node's, for one, does not.
  const [{ default: JSZip }, fileSaver] = await libraries
  const saveAs = fileSaver.saveAs ?? fileSaver.default
  const zip = new JSZip()
  const root = zip.folder(rootFolder)

  // Manifest
  const manifest = {
    exportDate: new Date().toISOString(),
    familyName: familyName || familyData.familyName || 'Unknown',
    counts: {
      memories: decMemories.length,
      moments: decMoments.length,
      journals: decJournals.length,
      children: decChildren.length,
      blackbox: decBlackbox.length,
      recipes: decRecipes.length,
      scrapbooks: decScrapbooks.length,
      collages: decCollages.length,
      highlights: decHighlights.length,
      bestOf: decBestOf.length,
      members: members.length,
      ourYearChapters: ourYear.chapters.length,
      mediaFiles: mediaResults.length,
      failedDownloads: failedDownloads.length,
    },
    // Which file holds which URL, so that a photo in memories.json can be
    // found in media/ without guessing.
    media: mediaResults.map(({ url, zipPath }) => ({ url, file: zipPath })),
    // Capsules and letters that were still sealed when this export ran. They are
    // present as metadata without their contents — deliberately, since an export
    // must not be a way around the seal. Re-export after they open.
    stillSealed: {
      capsules: decBlackbox.filter((c) => c.sealed).map((c) => c.id),
      ourYearLetters: ourYear.letters.filter((l) => l.sealed).map((l) => l.id),
    },
    failedDownloads,
  }

  root.file('manifest.json', JSON.stringify(manifest, null, 2))

  // Data JSONs
  const dataFolder = root.folder('data')
  dataFolder.file('memories.json', JSON.stringify(decMemories, null, 2))
  dataFolder.file('moments.json', JSON.stringify(decMoments, null, 2))
  dataFolder.file('journals.json', JSON.stringify(decJournals, null, 2))
  dataFolder.file('children.json', JSON.stringify(decChildren, null, 2))
  dataFolder.file('blackbox.json', JSON.stringify(decBlackbox, null, 2))
  dataFolder.file('recipes.json', JSON.stringify(decRecipes, null, 2))
  dataFolder.file('scrapbooks.json', JSON.stringify(decScrapbooks, null, 2))
  dataFolder.file('collages.json', JSON.stringify(decCollages, null, 2))
  dataFolder.file('highlights.json', JSON.stringify(decHighlights, null, 2))
  dataFolder.file('bestOf.json', JSON.stringify(decBestOf, null, 2))
  dataFolder.file('members.json', JSON.stringify(members, null, 2))
  dataFolder.file('family.json', JSON.stringify(familyData, null, 2))

  // Our Year belongs to two people rather than the family, so it gets its own
  // folder and is written only when the person exporting is one of them.
  if (ourYear.rituals.length > 0) {
    const ourYearFolder = root.folder('data/our-year')
    ourYearFolder.file('rituals.json', JSON.stringify(ourYear.rituals, null, 2))
    ourYearFolder.file('chapters.json', JSON.stringify(ourYear.chapters, null, 2))
    ourYearFolder.file('entries.json', JSON.stringify(ourYear.entries, null, 2))
    ourYearFolder.file('letters.json', JSON.stringify(ourYear.letters, null, 2))
  }

  // Media files
  for (const { zipPath, blob } of mediaResults) {
    root.file(zipPath, blob)
  }

  if (fileHandle) {
    await writeZipToFile(zip, fileHandle, signal)
  } else {
    const zipBlob = await zip.generateAsync({ type: 'blob' })
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    saveAs(zipBlob, `${rootFolder}.zip`)
  }

  onProgress({ phase: 'done', current: 1, total: 1 })

  // What the person must hear about: a backup that is missing files, or holds
  // capsules and letters only as their outlines, is not one to delete a
  // family on the strength of.
  return {
    mediaFiles: mediaResults.length,
    failedDownloads: failedDownloads.length,
    stillSealed: manifest.stillSealed.capsules.length + manifest.stillSealed.ourYearLetters.length,
  }
}

/** The name the archive is offered under. */
export function exportFileName(date = new Date()) {
  return `Kaydo-Export-${date.toISOString().slice(0, 10)}.zip`
}
