// @vitest-environment node
/**
 * How many families one account may found — firestore.rules (foundingCounted
 * and founders/{uid}) against the emulator.
 *
 * Storage and print quotas are kept per family, and any account with a
 * confirmed email could found as many families as it liked: each one a fresh
 * 10 GB of the shared Cloudinary plan. A family is now created only together
 * with the account's count of founded families, raised by one in the same
 * batch, up to MAX_FOUNDED_FAMILIES.
 *
 * Run with:  npm run test:rules
 * (Skipped by default — `npm test` stays emulator-free.)
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, writeBatch } from 'firebase/firestore'
import { readFileSync } from 'node:fs'
import { MAX_FOUNDED_FAMILIES } from '../constants/families'

const EMULATOR = globalThis.process?.env?.FIRESTORE_EMULATOR_HOST
const OWNER = 'uid-founder'

let testEnv

const asAccount = (uid = OWNER) => testEnv.authenticatedContext(uid, { email_verified: true }).firestore()

const familyData = (uid = OWNER) => ({
  adminUid: uid,
  adminUids: [uid],
  familyName: 'The Founders',
  familySlug: 'the-founders',
  encryptionKeyJwk: { k: 'the-secret-key', kty: 'oct' },
  needsSharedPassword: true,
})

// What the app writes (src/services/family.js), with the parts a test changes.
function found(db, familyId, { count, uid = OWNER, family = true, counter = true, lastFamilyId = familyId } = {}) {
  const batch = writeBatch(db)
  if (family) batch.set(doc(db, 'families', familyId), familyData(uid))
  if (counter) batch.set(doc(db, 'founders', uid), { count, lastFamilyId })
  return batch.commit()
}

describe.skipIf(!EMULATOR)('founding families', () => {
  beforeAll(async () => {
    const [host, port] = EMULATOR.split(':')
    testEnv = await initializeTestEnvironment({
      // Its own project: clearFirestore() wipes the whole project, and vitest
      // runs the rules suites in parallel.
      projectId: 'demo-kaydo-founders-rules',
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
    })
  })

  afterAll(async () => {
    await testEnv?.cleanup()
  })

  beforeEach(async () => {
    await testEnv.clearFirestore()
  })

  it('keeps the limit the app shows', () => {
    const rules = readFileSync('firestore.rules', 'utf8')
    const limits = [...rules.matchAll(/count <= (\d+)/g)].map((m) => Number(m[1]))
    expect(limits).toHaveLength(2)
    expect(new Set(limits)).toEqual(new Set([MAX_FOUNDED_FAMILIES]))
  })

  it(`lets an account found ${MAX_FOUNDED_FAMILIES} families, and no more`, async () => {
    const db = asAccount()
    for (let n = 1; n <= MAX_FOUNDED_FAMILIES; n++) await assertSucceeds(found(db, `family-${n}`, { count: n }))
    await assertFails(found(db, 'family-extra', { count: MAX_FOUNDED_FAMILIES + 1 }))
    // Nor by leaving the count where it is.
    await assertFails(found(db, 'family-extra', { count: MAX_FOUNDED_FAMILIES }))
  })

  it('refuses a family written without its count', async () => {
    await assertFails(found(asAccount(), 'family-1', { counter: false }))
    await assertFails(setDoc(doc(asAccount(), 'families', 'family-1'), familyData()))
  })

  it('counts by exactly one, for a family of this batch', async () => {
    const db = asAccount()
    await assertFails(found(db, 'family-1', { count: 0 }))
    await assertFails(found(db, 'family-1', { count: 2 }))
    await assertFails(found(db, 'family-1', { count: 1, lastFamilyId: 'family-other' }))
    await assertSucceeds(found(db, 'family-1', { count: 1 }))
  })

  it('cannot be set back, or raised without a family', async () => {
    const db = asAccount()
    await assertSucceeds(found(db, 'family-1', { count: 1 }))
    await assertFails(setDoc(doc(db, 'founders', OWNER), { count: 0, lastFamilyId: 'family-1' }))
    await assertFails(deleteDoc(doc(db, 'founders', OWNER)))
    // Naming a family that exists already is not founding one.
    await assertFails(found(db, 'family-1', { count: 2, family: false }))
    await assertFails(setDoc(doc(db, 'founders', OWNER), { count: 2, lastFamilyId: 'family-1', extra: true }))
  })

  it('lets two foundings at once not both take the last place', async () => {
    const db = asAccount()
    await assertSucceeds(found(db, 'family-a', { count: 1 }))
    // Both read a count of 1; the second commits after the first.
    await assertSucceeds(found(db, 'family-b', { count: 2 }))
    await assertFails(found(db, 'family-c', { count: 2 }))
  })

  it('is no one else\'s to raise or read', async () => {
    await assertFails(found(asAccount('uid-other'), 'family-1', { count: 1, uid: OWNER }))
    await assertSucceeds(found(asAccount(), 'family-1', { count: 1 }))
    await assertSucceeds(getDoc(doc(asAccount(), 'founders', OWNER)))
    await assertFails(getDoc(doc(asAccount('uid-other'), 'founders', OWNER)))
    await assertFails(getDocs(collection(asAccount(), 'founders')))
  })

  it('makes room again once a founded family is deleted', async () => {
    const db = asAccount()
    for (let n = 1; n <= MAX_FOUNDED_FAMILIES; n++) await assertSucceeds(found(db, `family-${n}`, { count: n }))
    // functions/familyDeletion.js counts a deleted family off.
    await testEnv.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'founders', OWNER), { count: MAX_FOUNDED_FAMILIES - 1, lastFamilyId: 'family-3' }),
    )
    await assertSucceeds(found(db, 'family-new', { count: MAX_FOUNDED_FAMILIES }))
  })
})
