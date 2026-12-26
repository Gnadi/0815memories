// @vitest-environment node
/**
 * Journal entries against the emulator: their text is stored rich, encrypted,
 * or as Markdown, a readable rich document is refused, and an entry from before
 * either editor stays editable. Their title, mood and volume are encrypted on
 * an entry marked `textEncrypted`, and the entries from before the mark are
 * encrypted in an admin's browser (src/services/legacyTextEncryption.js).
 *
 * Run with:  npm run test:rules
 * (Skipped by default — `npm test` stays emulator-free.)
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import {
  collection, deleteDoc, deleteField, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, setDoc, Timestamp,
  updateDoc, where, writeBatch,
} from 'firebase/firestore'
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { CIPHERTEXT, sealed } from './fakeCiphertext'
import { decryptText, generateEncryptionKey } from '../utils/encryption'
import { encryptFamilyJournals, encryptFamilyMediaTitles } from '../services/legacyTextEncryption'

// Set by `firebase emulators:exec`; absent during a plain `npm test`.
const EMULATOR = globalThis.process?.env?.FIRESTORE_EMULATOR_HOST

const FAMILY = 'family-1'
const ADMIN = 'uid-admin'

let testEnv

// An entry as the app writes it now: marked, its title, mood and volume
// encrypted.
const entry = (extra = {}) => ({
  familyId: FAMILY,
  childId: 'kid-1',
  title: sealed('First tooth'),
  emotion: sealed('love'),
  volume: sealed('Volume 1'),
  content: CIPHERTEXT,
  date: Timestamp.now(),
  textEncrypted: true,
  ...extra,
})

// An entry from before December 2026: the same three fields in clear, and
// no mark.
const IN_CLEAR = { title: 'First tooth', emotion: 'love', volume: 'Volume 1' }
const entryInClear = (extra = {}) => {
  const { textEncrypted: _mark, ...rest } = entry({ ...IN_CLEAR, ...extra })
  return rest
}

const RICH_DOC = { type: 'doc', content: [] }

describe.skipIf(!EMULATOR)('journals', () => {
  beforeAll(async () => {
    const [host, port] = EMULATOR.split(':')
    testEnv = await initializeTestEnvironment({
      // Its own project: clearFirestore() wipes the whole project, and vitest
      // runs the rules suites in parallel.
      projectId: 'demo-kaydo-journal-rules',
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
    })
  })

  afterAll(async () => {
    await testEnv?.cleanup()
  })

  beforeEach(async () => {
    await testEnv.clearFirestore()
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'families', FAMILY), { adminUid: ADMIN, adminUids: [ADMIN] })
      // An entry as every client wrote them before the editor: no format at all.
      await setDoc(doc(db, 'journals', 'legacy'), entry())
      await setDoc(doc(db, 'journals', 'clear'), entryInClear())
    })
  })

  const asAdmin = () => testEnv.authenticatedContext(ADMIN, { familyId: FAMILY, role: 'admin' }).firestore()
  const asViewer = () =>
    testEnv.authenticatedContext(`viewer:${FAMILY}`, { familyId: FAMILY, role: 'viewer' }).firestore()

  it('are stored rich, encrypted, or as Markdown', async () => {
    await assertSucceeds(setDoc(doc(asAdmin(), 'journals', 'rich'),
      entry({ contentFormat: 'rich', contentRich: CIPHERTEXT })))
    await assertSucceeds(setDoc(doc(asAdmin(), 'journals', 'md'), entry({ contentFormat: 'markdown' })))
  })

  it('are refused with a readable rich document', async () => {
    await assertFails(setDoc(doc(asAdmin(), 'journals', 'map'), entry({ contentRich: RICH_DOC })))
    await assertFails(setDoc(doc(asAdmin(), 'journals', 'json'), entry({ contentRich: JSON.stringify(RICH_DOC) })))
    await assertFails(updateDoc(doc(asAdmin(), 'journals', 'legacy'), { contentRich: JSON.stringify(RICH_DOC) }))
  })

  it('are refused in a format nobody reads', async () => {
    await assertFails(setDoc(doc(asAdmin(), 'journals', 'html'), entry({ contentFormat: 'html' })))
  })

  it('from before the editor stay editable, and switch between the formats', async () => {
    await assertSucceeds(updateDoc(doc(asAdmin(), 'journals', 'legacy'), { content: sealed('ciphertext 2') }))
    await assertSucceeds(updateDoc(doc(asAdmin(), 'journals', 'legacy'), {
      contentFormat: 'rich', contentRich: CIPHERTEXT,
    }))
    await assertSucceeds(updateDoc(doc(asAdmin(), 'journals', 'legacy'), {
      contentFormat: 'markdown', contentRich: deleteField(),
    }))
  })

  // The journal overview counts a child's entries and reads the latest one's
  // date (services/journals.js getJournalSummary), instead of every entry.
  const childEntries = (db) => query(
    collection(db, 'journals'),
    where('familyId', '==', FAMILY),
    where('childId', '==', 'kid-1'),
    orderBy('date', 'desc'),
  )

  it('can be counted and their latest found by an admin, by nobody else', async () => {
    await assertSucceeds(getCountFromServer(childEntries(asAdmin())))
    await assertSucceeds(getDocs(query(childEntries(asAdmin()), limit(1))))
    await assertFails(getCountFromServer(childEntries(asViewer())))
    await assertFails(getDocs(query(childEntries(asViewer()), limit(1))))
  })

  it('stay with the admins', async () => {
    await assertFails(getDoc(doc(asViewer(), 'journals', 'legacy')))
    await assertFails(setDoc(doc(asViewer(), 'journals', 'v'), entry({ contentFormat: 'markdown' })))
  })

  // Deleting a child deletes the entries written for them first, in batches
  // (services/journals.js deleteChildJournals), then the child.
  it("can be deleted in a batch with the child by an admin, by nobody else", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'children', 'kid-1'), { familyId: FAMILY, name: CIPHERTEXT })
      for (let i = 0; i < 40; i++) await setDoc(doc(db, 'journals', `e${i}`), entry())
    })
    const ids = (await getDocs(query(collection(asAdmin(), 'journals'),
      where('familyId', '==', FAMILY), where('childId', '==', 'kid-1')))).docs.map((d) => d.id)

    const viewer = asViewer()
    const viewerBatch = writeBatch(viewer)
    for (const id of ids) viewerBatch.delete(doc(viewer, 'journals', id))
    await assertFails(viewerBatch.commit())

    const admin = asAdmin()
    const batch = writeBatch(admin)
    for (const id of ids) batch.delete(doc(admin, 'journals', id))
    await assertSucceeds(batch.commit())
    await assertSucceeds(deleteDoc(doc(admin, 'children', 'kid-1')))
  })

  describe('title, mood and volume', () => {
    it('are refused in clear on a new entry, as an app from before writes it', async () => {
      await assertFails(setDoc(doc(asAdmin(), 'journals', 'n1'), entryInClear()))
    })

    it('are refused in clear on an entry marked as encrypted', async () => {
      for (const field of ['title', 'emotion', 'volume']) {
        await assertFails(setDoc(doc(asAdmin(), 'journals', `n-${field}`), entry({ [field]: IN_CLEAR[field] })))
        await assertFails(updateDoc(doc(asAdmin(), 'journals', 'legacy'), { [field]: IN_CLEAR[field] }))
      }
    })

    it('keep their mark', async () => {
      await assertFails(updateDoc(doc(asAdmin(), 'journals', 'legacy'), { ...IN_CLEAR, textEncrypted: false }))
    })

    it('stay editable in clear on an entry from before, until it is encrypted', async () => {
      await assertSucceeds(updateDoc(doc(asAdmin(), 'journals', 'clear'), { title: 'First tooth!' }))
      await assertSucceeds(updateDoc(doc(asAdmin(), 'journals', 'clear'), {
        title: sealed('t'), emotion: sealed('e'), volume: sealed('v'), textEncrypted: true,
      }))
    })

    it('cannot be marked while one of them is still in clear', async () => {
      await assertFails(updateDoc(doc(asAdmin(), 'journals', 'clear'), {
        title: sealed('t'), emotion: sealed('e'), textEncrypted: true,
      }))
    })
  })

  describe('encrypting the entries from before', () => {
    beforeAll(() => {
      if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
      }
    })

    it('encrypts title, mood, volume and media titles through the rules, and leaves the rest', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'journals', 'clear'), entryInClear({
          videos: [{ url: 'v.enc', title: 'Bath time' }],
          voiceMemos: [{ url: 'a.enc', title: 'Emma first words', duration: 3 }],
        }))
      })
      const { key } = await generateEncryptionKey()
      const before = (await getDoc(doc(asAdmin(), 'journals', 'legacy'))).data()

      expect(await encryptFamilyJournals(FAMILY, key, { database: asAdmin() })).toEqual({ encrypted: 1, failed: 0 })

      const done = (await getDoc(doc(asAdmin(), 'journals', 'clear'))).data()
      expect(done.textEncrypted).toBe(true)
      expect(done.content).toBe(CIPHERTEXT)
      for (const field of ['title', 'emotion', 'volume']) {
        expect(await decryptText(key, done[field])).toBe(IN_CLEAR[field])
      }
      expect(done.videos[0]).toMatchObject({ url: 'v.enc', titleEncrypted: true })
      expect(await decryptText(key, done.videos[0].title)).toBe('Bath time')
      expect(done.voiceMemos[0]).toMatchObject({ url: 'a.enc', duration: 3, titleEncrypted: true })
      expect(await decryptText(key, done.voiceMemos[0].title)).toBe('Emma first words')
      expect((await getDoc(doc(asAdmin(), 'journals', 'legacy'))).data()).toEqual(before)

      expect(await encryptFamilyJournals(FAMILY, key, { database: asAdmin() })).toEqual({ encrypted: 0, failed: 0 })
    })

    it('encrypts the video and voice memo titles of memories and moments', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore()
        await setDoc(doc(db, 'memories', 'm1'), {
          familyId: FAMILY, title: CIPHERTEXT, date: Timestamp.now(),
          videos: [{ url: 'v.enc', title: 'Bath time' }],
          voiceMemos: [{ url: 'a.enc', title: sealed('done'), titleEncrypted: true }],
        })
        await setDoc(doc(db, 'moments', 'o1'), {
          familyId: FAMILY, caption: 'Lake', date: Timestamp.now(), videos: [{ url: 'w.enc', title: 'Swim' }],
        })
      })
      const { key } = await generateEncryptionKey()

      const stats = await encryptFamilyMediaTitles(FAMILY, key, { database: asAdmin() })
      expect(stats).toEqual({ encrypted: 2, failed: 0, stopped: false })

      const memory = (await getDoc(doc(asAdmin(), 'memories', 'm1'))).data()
      expect(await decryptText(key, memory.videos[0].title)).toBe('Bath time')
      // Already encrypted: left as it was, not encrypted twice.
      expect(memory.voiceMemos[0].title).toBe(sealed('done'))
      const moment = (await getDoc(doc(asAdmin(), 'moments', 'o1'))).data()
      expect(await decryptText(key, moment.videos[0].title)).toBe('Swim')
      // A moment from before keeps its caption in clear: that is momentEncryption.js's.
      expect(moment.caption).toBe('Lake')
    })
  })
})
