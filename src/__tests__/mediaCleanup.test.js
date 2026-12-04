// @vitest-environment node
/**
 * The one-off clean-up of the whole Cloudinary account — functions/mediaCleanup.js,
 * run by scripts/cloudinary-cleanup.mjs.
 *
 * Deleting a photo cannot be undone, so most of these are about what is kept:
 * a file any document names, whatever the ledger says; the ledger's own files;
 * everything while a family has not indexed its media; and a file picked up
 * between the two looks the script takes.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  classifyAccount,
  cloudinaryAccountLister,
  cloudinaryTypedDestroyer,
  deletable,
  deleteFiles,
  stringsIn,
  summarize,
  toCsv,
} from '../../functions/mediaCleanup.js'
import { MEDIA_ASSETS, MEDIA_USAGE } from '../../functions/mediaSigning.js'
import { fakeAdminFirestore } from './fakeAdminFirestore.js'

const NOW = Date.parse('2026-12-04T10:00:00Z')
const hex = (c) => c.repeat(32)

const OLD_USED = 'kaydo/encrypted/usedfile0123456789'
const OLD_UNCLAIMED = 'kaydo/encrypted/lostfile0123456789'
const OLD_UNUSED = 'kaydo/encrypted/gonefile0123456789'
const OLD_ODD = 'kaydo/encrypted/odd'
const UNUSED_ID = `legacy~raw~${encodeURIComponent(OLD_UNUSED)}`
const ATTACHED_ID = `legacy~raw~${encodeURIComponent('kaydo/encrypted/heldfile0123456789')}`

function setup({ indexed = true } = {}) {
  return fakeAdminFirestore({
    'families/fam-1': indexed ? { mediaIndexedAt: new Date(NOW) } : {},
    [`${MEDIA_ASSETS}/${UNUSED_ID}`]: { familyId: 'fam-1', publicId: OLD_UNUSED, resourceType: 'raw', legacy: true, state: 'unused', refs: [], bytes: 30 },
    [`${MEDIA_ASSETS}/${ATTACHED_ID}`]: { familyId: 'fam-1', publicId: 'kaydo/encrypted/heldfile0123456789', resourceType: 'raw', legacy: true, state: 'attached', refs: ['memories/m1'] },
    [`${MEDIA_ASSETS}/${hex('a')}`]: { familyId: 'fam-1', publicId: `kaydo/fam-1/${hex('a')}`, resourceType: 'raw', state: 'attached', refs: ['moments/x'] },
    [`${MEDIA_ASSETS}/${hex('b')}`]: { familyId: 'fam-1', publicId: `kaydo/fam-1/${hex('b')}`, resourceType: 'raw', state: 'pending', refs: [] },
    [`${MEDIA_ASSETS}/${hex('d')}`]: { familyId: 'fam-1', publicId: `kaydo/fam-1/${hex('d')}`, resourceType: 'raw', state: 'attached', refs: ['memories/m1'] },
    [`${MEDIA_ASSETS}/${hex('e')}`]: { familyId: 'fam-1', publicId: `kaydo/fam-1/${hex('e')}`, resourceType: 'raw', state: 'detached', refs: [] },
    [`${MEDIA_USAGE}/fam-1`]: { bytes: 100, files: 3, unsized: 1 },
  })
}

const documents = (extra = []) => () => [
  // A legacy reference as the app writes it into mediaRefs from encrypted rich text.
  { familyId: 'fam-1', mediaRefs: { contentRich: [`legacy:raw/${OLD_USED}`, `kaydo/fam-1/${hex('f')}`] }, contentRich: 'ciphertext' },
  // A plaintext URL outside kaydo/, as on a custom login page.
  { loginCustomHtml: '<img src="https://res.cloudinary.com/x/image/upload/v1/branding/logo.png">' },
  ...extra,
]

const resources = {
  raw: [
    { public_id: OLD_USED, type: 'upload', bytes: 10 },
    { public_id: OLD_UNCLAIMED, type: 'upload', bytes: 20 },
    { public_id: OLD_UNUSED, type: 'upload', bytes: 30 },
    { public_id: OLD_ODD, type: 'upload', bytes: 1 },
    { public_id: 'kaydo/encrypted/heldfile0123456789', type: 'upload', bytes: 5 },
    { public_id: `kaydo/fam-1/${hex('a')}`, type: 'upload', bytes: 40 },
    { public_id: `kaydo/fam-1/${hex('b')}`, type: 'upload', bytes: 50 },
    { public_id: `kaydo/fam-1/${hex('c')}`, type: 'upload', bytes: 60 },
    // Cloudinary keeps the extension of the uploaded `encrypted.dat` on a raw
    // file, which the ledger and mediaRefs name without it.
    { public_id: `kaydo/fam-1/${hex('d')}.dat`, type: 'upload', bytes: 1 },
    { public_id: `kaydo/fam-1/${hex('e')}.dat`, type: 'upload', bytes: 1 },
    { public_id: `kaydo/fam-1/${hex('f')}.dat`, type: 'upload', bytes: 1 },
  ],
  image: [
    { public_id: 'branding/logo', type: 'upload', bytes: 7 },
    { public_id: 'samples/cat', type: 'upload', bytes: 8 },
    { public_id: 'kaydo/private0123456789abc', type: 'private', bytes: 9 },
  ],
  video: [],
}
// Raw files come in two pages, to see the cursor followed.
const list = vi.fn(async (type, cursor) => {
  const all = resources[type]
  if (type !== 'raw') return { resources: all }
  return cursor ? { resources: all.slice(4) } : { resources: all.slice(0, 4), next: 'p2' }
})

const verdicts = (run) => Object.fromEntries(run.files.map((f) => [`${f.resourceType}/${f.publicId}`, f.verdict]))

describe('classifyAccount', () => {
  it('gives every file in the account one verdict', async () => {
    const run = await classifyAccount({ db: setup(), list, documents: documents() })
    expect(run.documentCount).toBe(2)
    expect(run.familiesNotIndexed).toEqual([])
    expect(verdicts(run)).toEqual({
      [`raw/${OLD_USED}`]: 'in-use',
      [`raw/${OLD_UNCLAIMED}`]: 'orphan',
      [`raw/${OLD_UNUSED}`]: 'orphan',
      [`raw/${OLD_ODD}`]: 'orphan',
      'raw/kaydo/encrypted/heldfile0123456789': 'in-use',
      [`raw/kaydo/fam-1/${hex('a')}`]: 'in-use',
      // The daily clean-up's business, with its reservations.
      [`raw/kaydo/fam-1/${hex('b')}`]: 'managed',
      // A signed id the ledger does not know is not proof of anything.
      [`raw/kaydo/fam-1/${hex('c')}`]: 'review',
      [`raw/kaydo/fam-1/${hex('d')}.dat`]: 'in-use',
      [`raw/kaydo/fam-1/${hex('e')}.dat`]: 'managed',
      // Named by a document though the ledger lacks it: kept all the same.
      [`raw/kaydo/fam-1/${hex('f')}.dat`]: 'in-use',
      'image/branding/logo': 'in-use',
      'image/samples/cat': 'outside',
      'image/kaydo/private0123456789abc': 'review',
    })
    expect(run.files.find((f) => f.publicId === OLD_UNUSED).ledgerId).toBe(UNUSED_ID)
    expect(summarize(run.files).orphan).toEqual({ files: 3, bytes: 51 })
  })

  it('keeps any file a document names, whatever the ledger says', async () => {
    const run = await classifyAccount({
      db: setup(),
      list,
      documents: documents([{ title: 'x', thumbs: [`https://res.cloudinary.com/x/raw/upload/v1/${OLD_UNUSED}`, `kaydo/fam-1/${hex('b')}`] }]),
    })
    expect(verdicts(run)[`raw/${OLD_UNUSED}`]).toBe('in-use')
    expect(verdicts(run)[`raw/kaydo/fam-1/${hex('b')}`]).toBe('in-use')
  })

  it('names the families that have not indexed their media', async () => {
    const run = await classifyAccount({ db: setup({ indexed: false }), list, documents: documents() })
    expect(run.familiesNotIndexed).toEqual(['fam-1'])
  })
})

describe('deletable', () => {
  const run = (files, extra = {}) => ({ files, documentCount: 5, familiesNotIndexed: [], ...extra })
  const orphan = { resourceType: 'raw', type: 'upload', publicId: 'kaydo/a', verdict: 'orphan', bytes: 1 }
  const outside = { resourceType: 'image', type: 'upload', publicId: 'samples/b', verdict: 'outside', bytes: 1 }

  it('takes orphans, and files outside kaydo/ only when asked', () => {
    expect(deletable(run([orphan, outside]), run([orphan, outside]))).toEqual([orphan])
    expect(deletable(run([orphan, outside]), run([orphan, outside]), { outside: true })).toEqual([orphan, outside])
  })

  it('keeps a file the second look found in use', () => {
    expect(deletable(run([orphan]), run([{ ...orphan, verdict: 'in-use' }]))).toEqual([])
  })

  it('refuses while a family has not indexed its media, or no document was found', () => {
    expect(() => deletable(run([orphan], { familiesNotIndexed: ['fam-2'] }), run([orphan]))).toThrow(/fam-2/)
    expect(() => deletable(run([orphan]), run([orphan], { documentCount: 0 }))).toThrow(/No documents/)
  })
})

describe('deleteFiles', () => {
  it('deletes by resource and delivery type, and forgets the ledger entries of old files', async () => {
    const db = setup()
    const run = await classifyAccount({ db, list, documents: documents() })
    const files = deletable(run, run, { outside: true })
    const destroy = vi.fn(async (_rt, _type, ids) => new Set(ids))

    const stats = await deleteFiles({ db, destroy, files, now: () => NOW })

    expect(stats).toEqual({ deleted: 4, bytes: 59, failed: 0, raced: 0 })
    expect(destroy).toHaveBeenCalledWith('raw', 'upload', [OLD_UNCLAIMED, OLD_UNUSED, OLD_ODD])
    expect(destroy).toHaveBeenCalledWith('image', 'upload', ['samples/cat'])
    expect(db.collectionData(MEDIA_ASSETS)[UNUSED_ID]).toBeUndefined()
    expect(db.collectionData(MEDIA_USAGE)['fam-1']).toEqual({ bytes: 70, files: 2, unsized: 1 })
    // What is used, and what the daily clean-up looks after, is untouched.
    expect(db.collectionData(MEDIA_ASSETS)[ATTACHED_ID]).toBeDefined()
    expect(db.collectionData(MEDIA_ASSETS)[hex('b')]).toBeDefined()
  })

  it('keeps the entry as lost when a document picked the file up meanwhile', async () => {
    const db = setup()
    const file = { resourceType: 'raw', type: 'upload', publicId: OLD_UNUSED, bytes: 30, ledgerId: UNUSED_ID }
    await db.collection(MEDIA_ASSETS).doc(UNUSED_ID).set({ ...db.collectionData(MEDIA_ASSETS)[UNUSED_ID], state: 'attached', refs: ['memories/m2'] })

    const stats = await deleteFiles({ db, destroy: async (_r, _t, ids) => new Set(ids), files: [file], now: () => NOW })

    expect(stats.raced).toBe(1)
    expect(db.collectionData(MEDIA_ASSETS)[UNUSED_ID]).toMatchObject({ state: 'lost', lostAt: new Date(NOW) })
  })

  it('counts a refused or unconfirmed delete as failed and leaves its ledger entry', async () => {
    const db = setup()
    const file = { resourceType: 'raw', type: 'upload', publicId: OLD_UNUSED, bytes: 30, ledgerId: UNUSED_ID }
    const refused = await deleteFiles({ db, destroy: async () => { throw new Error('429') }, files: [file] })
    const unconfirmed = await deleteFiles({ db, destroy: async () => new Set(), files: [file] })
    expect(refused.failed).toBe(1)
    expect(unconfirmed.failed).toBe(1)
    expect(db.collectionData(MEDIA_ASSETS)[UNUSED_ID]).toBeDefined()
  })
})

describe('Cloudinary calls', () => {
  const config = (fetch) => ({ fetch, cloudName: 'demo', apiKey: 'key', secret: 'secret' })

  it('lists every delivery type, page by page', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ resources: [{ public_id: 'a' }], next_cursor: 'n' }) }))
    const page = await cloudinaryAccountLister(config(fetch))('image', 'c1')
    expect(page).toEqual({ resources: [{ public_id: 'a' }], next: 'n' })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/resources/image?max_results=500&next_cursor=c1')
    expect(init.headers.Authorization).toBe(`Basic ${btoa('key:secret')}`)
  })

  it('deletes under the delivery type given, and counts a file already gone as gone', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ deleted: { a: 'deleted', b: 'not_found', c: 'error' } }) }))
    const gone = await cloudinaryTypedDestroyer(config(fetch))('image', 'private', ['a', 'b', 'c'])
    expect([...gone].sort()).toEqual(['a', 'b'])
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/resources/image/private?public_ids%5B%5D=a&public_ids%5B%5D=b&public_ids%5B%5D=c')
    expect(init.method).toBe('DELETE')
  })

  it('throws when Cloudinary refuses', async () => {
    const fetch = async () => ({ ok: false, status: 401 })
    await expect(cloudinaryAccountLister(config(fetch))('raw')).rejects.toThrow(/401/)
    await expect(cloudinaryTypedDestroyer(config(fetch))('raw', 'upload', ['a'])).rejects.toThrow(/401/)
  })
})

describe('helpers', () => {
  it('finds strings at any depth, keys included, and skips other values', () => {
    expect(stringsIn({ a: ['x', { b: 'y' }], n: 1, d: new Date(0) })).toEqual(['a', 'x', 'b', 'y', 'n', 'd'])
  })

  it('writes CSV with quoting where needed', () => {
    const csv = toCsv([{ verdict: 'orphan', reason: 'a, "b"', resourceType: 'raw', type: 'upload', publicId: 'p', bytes: 1, createdAt: '' }])
    expect(csv).toBe('verdict,reason,resourceType,type,publicId,bytes,createdAt\norphan,"a, ""b""",raw,upload,p,1,\n')
  })
})
