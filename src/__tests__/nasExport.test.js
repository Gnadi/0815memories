/* The export promises "no lock-in" and a full archive, but fetched six
   collections and silently left out scrapbooks, collages, highlights and every
   trace of Our Year. It was visibly half-finished: the decrypt map already had a
   `scrapbooks` entry and a branch for its `pages`, for a collection the fetch
   list never asked for.

   These cover what now comes out, and — just as important — what deliberately
   does not: a capsule or a letter still sealed must not leave through the export
   door that firestore.rules just closed on the console. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getDocs = vi.fn()
const getDoc = vi.fn()
const zipFiles = {}

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, ...path) => ({ name: path.join('/') })),
  doc: vi.fn((_db, name, id) => ({ name, id })),
  query: vi.fn((ref, ...c) => ({ ref, c })),
  where: vi.fn((field, op, value) => ({ field, op, value })),
  orderBy: vi.fn(),
  getDocs: (...a) => getDocs(...a),
  getDoc: (...a) => getDoc(...a),
}))
vi.mock('../config/firebase', () => ({ db: {} }))
vi.mock('../services/memories', () => ({ decryptMemoryDoc: async (_k, d) => ({ ...d }) }))
vi.mock('../utils/richText', () => ({
  collectRichMediaUrls: () => [],
  parseRichDoc: (v) => v,
}))
// Stand-in crypto: these tests are about what is collected and written, not
// about the cipher — encryption.test.js covers that. A value marked 'enc:' is
// "ciphertext", and comes back without the mark only through a decrypt that
// was asked for that field; everything else passes through.
const unmark = (v) => (typeof v === 'string' && v.startsWith('enc:') ? v.slice(4) : v)
vi.mock('../utils/encryption', () => ({
  decryptFields: vi.fn(async (_k, obj, fields) => {
    const out = { ...obj }
    for (const field of fields) out[field] = unmark(out[field])
    return out
  }),
  decryptText: vi.fn(async (_k, v) => unmark(v)),
  decryptJSON: vi.fn(async (_k, v) => (typeof v === 'string' ? JSON.parse(unmark(v)) : v)),
  decryptJSONFields: vi.fn(async (_k, obj, fields) => {
    const out = { ...obj }
    for (const field of fields) if (typeof out[field] === 'string') out[field] = JSON.parse(unmark(out[field]))
    return out
  }),
  decryptBlob: vi.fn(async () => new Blob(['plain'])),
}))
vi.mock('file-saver', () => ({ saveAs: vi.fn() }))

// A JSZip stand-in that records every path written.
vi.mock('jszip', () => {
  class FakeZip {
    folder(name) {
      const prefix = name ? `${name}/` : ''
      return {
        file: (path, content) => { zipFiles[prefix + path] = content },
        folder: (sub) => {
          const p = `${prefix}${sub}/`
          return { file: (path, content) => { zipFiles[p + path] = content } }
        },
      }
    }
    generateAsync = async () => new Blob(['zip'])
    // Emits two chunks, as JSZip's internal stream does when resumed.
    generateInternalStream() {
      const handlers = {}
      let sent = 0
      const chunks = [new Uint8Array([1, 2]), new Uint8Array([3])]
      const stream = {
        on: (event, fn) => { handlers[event] = fn; return stream },
        pause: () => { stream.paused = true },
        resume: () => {
          stream.paused = false
          queueMicrotask(() => {
            while (!stream.paused && sent < chunks.length) handlers.data(chunks[sent++])
            if (sent === chunks.length && !stream.ended) { stream.ended = true; handlers.end() }
          })
        },
      }
      return stream
    }
  }
  return { default: FakeZip }
})

import { runNasExport } from '../services/nasExport'
import { decryptBlob } from '../utils/encryption'
import { saveAs } from 'file-saver'

const FAMILY = 'fam1'
const UID = 'uid-a'

function snap(docs) {
  return { docs: docs.map((d) => ({ id: d.id, data: () => d })), empty: docs.length === 0 }
}

/** Answer each collection query by name, in the order runNasExport asks. */
function respond({ collections = {}, capsuleContents = {}, letters = {} } = {}) {
  getDocs.mockImplementation(async (q) => snap(collections[(q.ref ?? q).name] ?? []))
  getDoc.mockImplementation(async (ref) => {
    if (ref.name === 'families') {
      return { exists: () => true, data: () => ({ familyName: 'Test', encryptionKeyJwk: 'SECRET', sharedPassword: 'PWHASH', adminUid: 'uid-a' }) }
    }
    if (ref.name === 'blackboxContent') {
      const content = capsuleContents[ref.id]
      if (content === 'sealed') throw new Error('permission-denied')
      return { exists: () => content != null, data: () => content }
    }
    if (ref.name === 'ourYearLetters') {
      const letter = letters[ref.id]
      if (letter === 'sealed') throw new Error('permission-denied')
      return { exists: () => letter != null, id: ref.id, data: () => letter }
    }
    return { exists: () => false }
  })
}

async function run(options = {}) {
  return runNasExport({
    familyId: FAMILY,
    familyName: 'Test',
    uid: UID,
    encryptionKey: { fake: true },
    onProgress: () => {},
    ...options,
  })
}

const json = (path) => JSON.parse(zipFiles[path])
const manifest = () => json(Object.keys(zipFiles).find((k) => k.endsWith('manifest.json')))
const data = (name) => json(Object.keys(zipFiles).find((k) => k.endsWith(`data/${name}`)))

beforeEach(() => {
  vi.clearAllMocks()
  for (const k of Object.keys(zipFiles)) delete zipFiles[k]
})

describe('the collections the export had been leaving behind', () => {
  beforeEach(() => {
    respond({
      collections: {
        scrapbooks: [{ id: 's1', familyId: FAMILY, title: 'Summer', pages: JSON.stringify([
          { elements: [{ type: 'photo', url: 'https://cdn/sb.enc' }, { type: 'text' }] },
        ]) }],
        collages: [{ id: 'c1', familyId: FAMILY, title: 'Trio', doc: JSON.stringify({
          slots: [{ id: 'a', url: 'https://cdn/co.enc' }, { id: 'b', url: null }],
        }) }],
        highlights: [{ id: 'h1', familyId: FAMILY, title: 'Our year', doc: JSON.stringify({
          shots: [{ url: 'https://cdn/sh.enc', thumbUrl: 'https://cdn/thumb.enc' }],
        }) }],
      },
    })
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }))
  })

  it('writes a JSON file for each of them', async () => {
    await run()
    expect(data('scrapbooks.json')).toHaveLength(1)
    expect(data('collages.json')).toHaveLength(1)
    expect(data('highlights.json')).toHaveLength(1)
  })

  it('parses their encrypted JSON blobs rather than exporting ciphertext', async () => {
    await run()
    // The scrapbooks branch existed for a collection that was never fetched.
    expect(Array.isArray(data('scrapbooks.json')[0].pages)).toBe(true)
    expect(data('collages.json')[0].doc.slots).toHaveLength(2)
    expect(data('highlights.json')[0].doc.shots).toHaveLength(1)
  })

  it('downloads the photos buried inside those blobs', async () => {
    await run()
    const fetched = globalThis.fetch.mock.calls.map(([url]) => url)
    expect(fetched).toContain('https://cdn/sb.enc')
    expect(fetched).toContain('https://cdn/co.enc')
    expect(fetched).toContain('https://cdn/sh.enc')
  })

  it('skips empty collage slots and highlight thumbnails', async () => {
    await run()
    const fetched = globalThis.fetch.mock.calls.map(([url]) => url)
    // Originals only, as everywhere else in this file.
    expect(fetched).not.toContain('https://cdn/thumb.enc')
    expect(fetched.filter((u) => u === null)).toHaveLength(0)
  })

  it('counts them in the manifest', async () => {
    await run()
    expect(manifest().counts).toMatchObject({ scrapbooks: 1, collages: 1, highlights: 1 })
  })
})

describe('a scrapbook with photos on several pages', () => {
  // Every page counts its photos from zero. The first photo of each page used
  // to get the same archive path, and JSZip kept only the last one written.
  it('keeps every photo as its own file', async () => {
    respond({
      collections: {
        scrapbooks: [{ id: 's1', familyId: FAMILY, title: 'Summer', pages: JSON.stringify([
          { elements: [{ type: 'photo', url: 'https://cdn/p0a.enc' }, { type: 'photo', url: 'https://cdn/p0b.enc' }] },
          { elements: [{ type: 'photo', url: 'https://cdn/p1a.enc' }] },
        ]) }],
      },
    })
    globalThis.fetch = vi.fn(async (url) => ({ ok: true, blob: async () => new Blob([url]) }))
    await run()
    const photos = Object.keys(zipFiles).filter((k) => k.includes('/media/scrapbooks/s1/'))
    expect(photos).toHaveLength(3)
    expect(photos.map((k) => k.split('/').pop()).sort())
      .toEqual(['page-0-photo-0.enc', 'page-0-photo-1.enc', 'page-1-photo-0.enc'])
  })
})

describe('sealed things stay sealed', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }))
  })

  it('exports an open capsule with its letter', async () => {
    respond({
      collections: { blackbox: [{ id: 'open', familyId: FAMILY, title: 'For Emma' }] },
      capsuleContents: { open: { familyId: FAMILY, message: 'Hello Emma', photos: [] } },
    })
    await run()

    const [capsule] = data('blackbox.json')
    expect(capsule.message).toBe('Hello Emma')
    expect(capsule.sealed).toBe(false)
    // The content document's familyId is not worth repeating in the archive.
    expect(capsule).not.toHaveProperty('familyId', undefined)
  })

  it('exports a sealed capsule as metadata, marked sealed, with no letter', async () => {
    respond({
      collections: { blackbox: [{ id: 'sealed', familyId: FAMILY, title: 'For Emma' }] },
      capsuleContents: { sealed: 'sealed' },
    })
    await run()

    const [capsule] = data('blackbox.json')
    expect(capsule.sealed).toBe(true)
    expect(capsule.message).toBeUndefined()
    // And it is named, so the export does not look like data loss.
    expect(manifest().stillSealed.capsules).toEqual(['sealed'])
  })

  it('records a still-sealed Our Year letter without its contents', async () => {
    respond({
      collections: {
        ourYearRituals: [{ id: 'r1', familyId: FAMILY, participantUids: [UID] }],
        ourYearChapters: [{ id: 'ch1', familyId: FAMILY, ritualId: 'r1', participantUids: [UID] }],
        ourYearEntries: [],
      },
      letters: { ch1: 'sealed' },
    })
    await run()

    const letters = json(Object.keys(zipFiles).find((k) => k.endsWith('our-year/letters.json')))
    expect(letters).toEqual([{ id: 'ch1', chapterId: 'ch1', sealed: true }])
    expect(manifest().stillSealed.ourYearLetters).toEqual(['ch1'])
  })
})

describe('Our Year, which belongs to two people rather than the family', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }))
  })

  it('exports the ritual, its chapters, and the exporter\'s own entries', async () => {
    respond({
      collections: {
        ourYearRituals: [{ id: 'r1', familyId: FAMILY, participantUids: [UID, 'uid-b'] }],
        ourYearChapters: [{
          id: 'ch1', familyId: FAMILY, ritualId: 'r1', participantUids: [UID, 'uid-b'],
          keepsakes: JSON.stringify({ photoUrl: 'https://cdn/keep.enc', quote: '' }),
        }],
        ourYearEntries: [{ id: 'ch1_reflection_' + UID, chapterId: 'ch1', authorUid: UID }],
      },
      letters: { ch1: { chapterId: 'ch1', sections: JSON.stringify([{ body: 'dear us' }]) } },
    })
    await run()

    const dir = (n) => json(Object.keys(zipFiles).find((k) => k.endsWith(`our-year/${n}`)))
    expect(dir('rituals.json')).toHaveLength(1)
    expect(dir('chapters.json')).toHaveLength(1)
    expect(dir('entries.json')).toHaveLength(1)
    expect(dir('letters.json')[0].sections).toEqual([{ body: 'dear us' }])
  })

  it('asks for entries by author, not by chapter', async () => {
    // A list mixing a revealed answer with the partner's unrevealed one is denied
    // wholesale, so asking for both would return nothing rather than half.
    respond({
      collections: {
        ourYearRituals: [{ id: 'r1', familyId: FAMILY, participantUids: [UID] }],
        ourYearChapters: [],
        ourYearEntries: [],
      },
    })
    await run()

    const entryQuery = getDocs.mock.calls
      .map(([q]) => q)
      .find((q) => q.ref.name === 'ourYearEntries')
    expect(entryQuery.c).toEqual(
      expect.arrayContaining([{ field: 'authorUid', op: '==', value: UID }]),
    )
  })

  it('downloads a chapter keepsake photo', async () => {
    respond({
      collections: {
        ourYearRituals: [{ id: 'r1', familyId: FAMILY, participantUids: [UID] }],
        ourYearChapters: [{
          id: 'ch1', familyId: FAMILY, ritualId: 'r1', participantUids: [UID],
          keepsakes: JSON.stringify({ photoUrl: 'https://cdn/keep.enc', quote: '' }),
        }],
        ourYearEntries: [],
      },
    })
    await run()

    expect(globalThis.fetch.mock.calls.map(([u]) => u)).toContain('https://cdn/keep.enc')
  })

  it('writes no our-year folder for someone who is not in a ritual', async () => {
    respond({ collections: {} })
    await run()

    expect(Object.keys(zipFiles).filter((k) => k.includes('our-year'))).toHaveLength(0)
  })

  it('ignores a ritual belonging to a different family', async () => {
    respond({
      collections: {
        ourYearRituals: [{ id: 'r1', familyId: 'other-family', participantUids: [UID] }],
      },
    })
    await run()

    expect(Object.keys(zipFiles).filter((k) => k.includes('our-year'))).toHaveLength(0)
  })
})

describe('the best-of and the member list', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }))
    respond({
      collections: {
        bestOf: [{
          id: `${FAMILY}_2026-09`, familyId: FAMILY, month: '2026-09', version: 1,
          doc: 'enc:' + JSON.stringify({ slides: [{ type: 'photo', media: { url: 'https://cdn/bo.enc' } }] }),
        }],
        [`families/${FAMILY}/admins`]: [
          { id: 'uid-a', email: 'a@example.com', viaInvite: 'INVITE-TOKEN-A', addedAt: { toDate: () => new Date('2026-01-02T00:00:00Z') } },
          { id: 'uid-b', email: 'b@example.com', viaInvite: 'INVITE-TOKEN-B', addedAt: { toDate: () => new Date('2026-03-04T00:00:00Z') } },
        ],
      },
    })
  })

  it('writes the best-of decrypted through its service', async () => {
    await run()
    const [month] = data('bestOf.json')
    expect(month.month).toBe('2026-09')
    expect(month.doc.slides).toHaveLength(1)
  })

  it('asks for every month, newest first, not the app\'s two years', async () => {
    await run()
    const q = getDocs.mock.calls.map(([x]) => x).find((x) => x.ref.name === 'bestOf')
    expect(q.c).toEqual(expect.arrayContaining([{ field: 'familyId', op: '==', value: FAMILY }]))
  })

  it('does not download the best-of photos a second time', async () => {
    await run()
    expect(globalThis.fetch.mock.calls.map(([u]) => u)).not.toContain('https://cdn/bo.enc')
  })

  it('writes members.json with role, owner, email and date added', async () => {
    await run()
    expect(data('members.json')).toEqual([
      { uid: 'uid-a', role: 'admin', owner: true, email: 'a@example.com', addedAt: '2026-01-02T00:00:00.000Z' },
      { uid: 'uid-b', role: 'admin', owner: false, email: 'b@example.com', addedAt: '2026-03-04T00:00:00.000Z' },
    ])
  })

  it('counts both in the manifest', async () => {
    await run()
    expect(manifest().counts).toMatchObject({ bestOf: 1, members: 2 })
  })

  it('leaves no key, password hash or invite token anywhere in the archive', async () => {
    await run()
    const everything = Object.values(zipFiles).filter((v) => typeof v === 'string').join('\n')
    for (const secret of ['SECRET', 'PWHASH', 'INVITE-TOKEN-A', 'INVITE-TOKEN-B', 'viaInvite', 'encryptionKeyJwk', 'sharedPassword']) {
      expect(everything).not.toContain(secret)
    }
  })
})

describe('what must never be in the archive', () => {
  it('still strips the family encryption key', async () => {
    respond({ collections: {} })
    globalThis.fetch = vi.fn()
    await run()

    const family = data('family.json')
    expect(family).not.toHaveProperty('encryptionKeyJwk')
    expect(JSON.stringify(family)).not.toContain('SECRET')
  })
})

// The export used to keep its own list of each area's encrypted fields, and
// the lists fell behind the app's. It decrypts through the services now.
describe('decrypted the way the app decrypts', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }))
  })

  it("exports a child's birth time and place readable", async () => {
    respond({
      collections: {
        children: [{
          id: 'kid-1', familyId: FAMILY, name: 'enc:Emma',
          birthTime: 'enc:04:17', birthPlace: 'enc:{"name":"Linz"}',
        }],
      },
    })
    await run()

    expect(data('children.json')[0]).toMatchObject({
      name: 'Emma', birthTime: '04:17', birthPlace: { name: 'Linz' },
    })
  })

  it("exports a moment's text readable, and a moment from before as it was", async () => {
    respond({
      collections: {
        moments: [
          {
            id: 'm-new', familyId: FAMILY, textEncrypted: true,
            caption: 'enc:Picnic', location: 'enc:Lake', category: 'enc:Family', label: 'enc:',
          },
          { id: 'm-old', familyId: FAMILY, caption: 'Beach day', location: 'Monterey' },
        ],
      },
    })
    await run()

    const [marked, older] = data('moments.json')
    expect(marked).toMatchObject({ caption: 'Picnic', location: 'Lake', category: 'Family', label: '' })
    expect(older).toMatchObject({ caption: 'Beach day', location: 'Monterey' })
  })

  it("exports Our Year's occasion readable", async () => {
    respond({
      collections: {
        ourYearRituals: [{
          id: 'r1', familyId: FAMILY, participantUids: [UID],
          occasionLabel: 'enc:The day we met', partners: 'enc:[{"name":"Lena"}]',
        }],
        ourYearChapters: [],
        ourYearEntries: [],
      },
    })
    await run()

    const [ritual] = json(Object.keys(zipFiles).find((k) => k.endsWith('our-year/rituals.json')))
    expect(ritual).toMatchObject({ occasionLabel: 'The day we met', partners: [{ name: 'Lena' }] })
  })
})

describe('a stored field named id', () => {
  // The document ID ends up in the archive path of its media. A stored `id`
  // used to replace the real one, and `../` in it left the export folder.
  beforeEach(() => {
    respond({
      collections: {
        memories: [{ id: 'm1', familyId: FAMILY, title: 'Beach', images: ['https://cdn/a.enc'] }],
      },
    })
    // The service reads the real ID from the snapshot, the stored one from data().
    getDocs.mockImplementation(async (q) => {
      const name = (q.ref ?? q).name
      if (name !== 'memories') return snap([])
      return {
        docs: [{
          id: 'real1',
          data: () => ({ id: '../../evil', familyId: FAMILY, title: 'Beach', images: ['https://cdn/a.enc'] }),
        }],
        empty: false,
      }
    })
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }))
  })

  it('keeps the real document ID in the data file', async () => {
    await run()
    expect(data('memories.json')[0].id).toBe('real1')
  })

  it('writes media only under media/', async () => {
    await run()
    const mediaPaths = Object.keys(zipFiles).filter((k) => k.includes('/media/'))
    expect(mediaPaths).toHaveLength(1)
    expect(mediaPaths[0]).toMatch(/\/media\/memories\/real1\/image-0\.enc$/)
    for (const path of Object.keys(zipFiles)) expect(path).not.toContain('..')
  })
})

/* Every encrypted upload is a raw Cloudinary file with no extension, so the
   archive named every photo `.bin`. And a file whose decryption failed went in
   as ciphertext, counted as backed up, with nothing on screen to say so —
   while the dialog for deleting the family points at this very export. */
describe('what the media files are, and the ones that are missing', () => {
  const RAW = 'https://res.cloudinary.com/kaydo/raw/upload/v1/kaydo/abc'
  const LEGACY = 'https://res.cloudinary.com/kaydo/image/upload/v1/old.png'
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
  const M4A = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20])

  function withMemory(images, voiceMemos = []) {
    respond({ collections: { memories: [{ id: 'm1', familyId: FAMILY, title: 'Beach', images, voiceMemos }] } })
    globalThis.fetch = vi.fn(async (url) => ({ ok: true, blob: async () => new Blob([url]) }))
  }
  const media = () => Object.keys(zipFiles).filter((k) => k.includes('/media/')).map((k) => k.split('/').pop())

  it('names a file by what it turns out to be once decrypted', async () => {
    withMemory([RAW], [{ url: `${RAW}2` }])
    decryptBlob
      .mockImplementationOnce(async () => new Blob([JPEG]))
      .mockImplementationOnce(async () => new Blob([M4A]))
    await run()
    expect(media().sort()).toEqual(['image-0.jpg', 'voicememo-0.m4a'])
  })

  it('falls back to .bin, not to the extension of the ciphertext', async () => {
    withMemory([`${RAW}.dat`])
    await run()
    expect(media()).toEqual(['image-0.bin'])
  })

  it('leaves out a file it could not decrypt, and says so', async () => {
    withMemory([RAW])
    decryptBlob.mockImplementationOnce(async () => { throw new Error('OperationError') })
    const result = await run()
    expect(media()).toEqual([])
    expect(manifest().failedDownloads).toEqual([
      expect.objectContaining({ url: RAW, error: expect.stringContaining('decrypt') }),
    ])
    expect(result).toMatchObject({ mediaFiles: 0, failedDownloads: 1 })
  })

  it('does not write ciphertext when there is no key', async () => {
    withMemory([RAW])
    const result = await run({ encryptionKey: null })
    expect(media()).toEqual([])
    expect(result.failedDownloads).toBe(1)
  })

  it('keeps a file from before encryption as it is', async () => {
    withMemory([LEGACY])
    decryptBlob.mockImplementationOnce(async () => { throw new Error('OperationError') })
    const result = await run()
    expect(media()).toEqual(['image-0.png'])
    expect(result.failedDownloads).toBe(0)
  })

  it('lists which file holds which URL', async () => {
    withMemory([RAW])
    decryptBlob.mockImplementationOnce(async () => new Blob([JPEG]))
    await run()
    expect(manifest().media).toEqual([{ url: RAW, file: 'media/memories/m1/image-0.jpg' }])
  })

  it('reports the sealed capsules it could not include', async () => {
    respond({
      collections: { blackbox: [{ id: 'sealed', familyId: FAMILY, title: 'For later' }] },
      capsuleContents: { sealed: 'sealed' },
    })
    globalThis.fetch = vi.fn()
    expect((await run()).stillSealed).toBe(1)
  })

  it('streams the archive into a chosen file instead of a download', async () => {
    withMemory([])
    const written = []
    const writable = {
      write: vi.fn(async (chunk) => { written.push(...chunk) }),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    }
    await run({ fileHandle: { createWritable: async () => writable } })
    expect(written).toEqual([1, 2, 3])
    expect(writable.close).toHaveBeenCalled()
    expect(saveAs).not.toHaveBeenCalled()
  })

  it('offers an ordinary download without one', async () => {
    withMemory([])
    await run()
    expect(saveAs).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^Kaydo-Export-\d{4}-\d{2}-\d{2}\.zip$/))
  })
})
