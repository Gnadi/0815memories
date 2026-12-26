/**
 * One format for the public ids of uploads, on both sides.
 *
 * The server names each upload (functions/mediaSigning.js) and later knows a
 * file as a family's by its id (mediaRefs.js, mediaInventory.js); the browser
 * finds the ids in what it writes (src/services/mediaRefs.js) with patterns
 * of its own, since it cannot import the functions. Each side's tests built
 * their own example ids, so a change to the format on one side — a new prefix,
 * a longer id — kept every test green while new uploads stood in no
 * document's refs, pending until the clean-up deleted them. Here the ids the
 * server makes go through the browser's code.
 */
import { describe, it, expect } from 'vitest'
import { mediaIdsIn, mediaRefsForCreate } from '../services/mediaRefs'
import { signUpload, UPLOAD_KINDS } from '../../functions/mediaSigning.js'
import { SIGNED_ID } from '../../functions/mediaIds.js'
import { ledgerIdOf } from '../../functions/mediaRefs.js'
import { FAMILY_DELETIONS as MARKERS } from '../../functions/familyDeletionMarkers.js'
import { FAMILY_DELETIONS } from '../../functions/familyDeletion.js'
import { DELETION_MARKERS } from '../../functions/slugs.js'
import { fakeAdminFirestore } from './fakeAdminFirestore.js'

const FAMILY = 'fam_1-x'
const ADMIN = 'uid-admin'

async function signed(kind) {
  const db = fakeAdminFirestore({ [`families/${FAMILY}`]: { adminUids: [ADMIN] } })
  const result = await signUpload({
    db,
    apiKey: 'api-key',
    secret: 'api-secret',
    limits: { uploadsPerHour: 10, familyBytes: 1e9, maxFileBytes: 1e8 },
    now: () => Date.parse('2026-12-20T10:00:00Z'),
  }, ADMIN, { familyId: FAMILY, kind })
  return { ...result, ledger: db.collectionData('mediaAssets') }
}

describe('a public id the server signs', () => {
  for (const kind of Object.keys(UPLOAD_KINDS)) {
    it(`is found by the browser and claimed by the server (${kind})`, async () => {
      const { publicId, resourceType, ledger } = await signed(kind)
      const url = `https://res.cloudinary.com/demo/${resourceType}/upload/v1734000000/${publicId}`

      // The browser: as a bare id, as a delivery URL and inside a rich document.
      expect(mediaIdsIn(publicId)).toEqual([publicId])
      expect(mediaIdsIn(url)).toEqual([publicId])
      expect(mediaIdsIn(JSON.stringify({ type: 'image', attrs: { src: url } }))).toEqual([publicId])
      expect(mediaRefsForCreate({ images: [url] }).mediaRefs).toEqual({ images: [publicId] })

      // The server: the id names its own ledger entry, the one signing wrote.
      expect(SIGNED_ID.test(publicId)).toBe(true)
      expect(Object.keys(ledger)).toEqual([ledgerIdOf(publicId)])
    })
  }
})

describe('the browser and the server', () => {
  const asset = '0123456789abcdef0123456789abcdef'
  const samples = [
    `kaydo/${FAMILY}/${asset}`,
    `kaydo/public/${FAMILY}/${asset}`,
    `kaydo/${FAMILY}/${asset.slice(1)}`,
    `kaydo/${FAMILY}/${asset}0`,
    `kaydo/${FAMILY}/${asset.toUpperCase()}`,
    `kaydo/f/${FAMILY}/encrypted/abcdefghij1234567890`,
    `kaydo/encrypted/abcdefghij1234567890`,
    `kaydo/${'x'.repeat(101)}/${asset}`,
    `other/${FAMILY}/${asset}`,
  ]

  it('agree on which ids were signed', () => {
    for (const id of samples) {
      const byBrowser = mediaIdsIn(id).includes(id)
      expect(byBrowser, id).toBe(SIGNED_ID.test(id))
    }
  })
})

describe('the family deletion marker', () => {
  it('is one collection for every module that checks it', () => {
    expect(FAMILY_DELETIONS).toBe(MARKERS)
    expect(DELETION_MARKERS).toBe(MARKERS)
  })
})
