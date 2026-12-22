/**
 * Tests for functions/push.js — the two decisions that determine whether a
 * family keeps receiving notifications at all.
 *
 * Both replace behaviour that was wrong in the previous dispatcher:
 *
 *   1. It deleted a token document on *any* rejected send, so a transient FCM
 *      error unsubscribed a healthy device for good.
 *   2. It sent one hard-coded English string, composed by the client, carrying
 *      the plaintext title of an encrypted memory.
 *
 * The module imports no firebase-admin, so it runs in this suite as-is.
 */
import { describe, it, expect } from 'vitest'
import {
  COPY,
  anniversaryCopy,
  announces,
  chunk,
  groupTokensByLang,
  isDeadToken,
  normalizeLang,
} from '../../functions/push.js'

/** Stands in for a Firestore QueryDocumentSnapshot. */
const tokenDoc = (data) => ({ data: () => data })

describe('announces', () => {
  it('announces a new memory or moment of a family', () => {
    expect(announces({ familyId: 'fam-1', createdByUid: 'uid-1' })).toBe(true)
  })

  it('stays quiet for an entry converted from the other kind, and for one with no family', () => {
    expect(announces({ familyId: 'fam-1', convertedFrom: 'memories' })).toBe(false)
    expect(announces({ familyId: 'fam-1', convertedFrom: 'moments' })).toBe(false)
    expect(announces({ caption: 'x' })).toBe(false)
    expect(announces(undefined)).toBe(false)
  })
})

describe('isDeadToken', () => {
  it('deletes a token FCM says is unregistered', () => {
    expect(isDeadToken('messaging/registration-token-not-registered')).toBe(true)
    expect(isDeadToken('messaging/invalid-registration-token')).toBe(true)
  })

  it('keeps the token when FCM is merely having a bad minute', () => {
    // The whole point: these used to delete the document too.
    expect(isDeadToken('messaging/server-unavailable')).toBe(false)
    expect(isDeadToken('messaging/internal-error')).toBe(false)
    expect(isDeadToken('messaging/quota-exceeded')).toBe(false)
    expect(isDeadToken(undefined)).toBe(false)
  })
})

describe('normalizeLang', () => {
  it('maps regional English variants onto en', () => {
    expect(normalizeLang('en-GB')).toBe('en')
    expect(normalizeLang('EN')).toBe('en')
  })

  it('falls back to German for anything else', () => {
    expect(normalizeLang('de-AT')).toBe('de')
    expect(normalizeLang('fr')).toBe('de')
    expect(normalizeLang(undefined)).toBe('de')
  })
})

describe('groupTokensByLang', () => {
  it('splits devices by the language they read', () => {
    const groups = groupTokensByLang([
      tokenDoc({ token: 'a', lang: 'de' }),
      tokenDoc({ token: 'b', lang: 'en-US' }),
      tokenDoc({ token: 'c' }),
    ])
    expect([...groups.keys()].sort()).toEqual(['de', 'en'])
    expect(groups.get('de')).toHaveLength(2)
    expect(groups.get('en')).toHaveLength(1)
  })

  it('leaves the author of the memory alone', () => {
    const groups = groupTokensByLang(
      [
        tokenDoc({ token: 'author', lang: 'de', uid: 'uid-1' }),
        tokenDoc({ token: 'other', lang: 'de', uid: 'uid-2' }),
      ],
      { excludeUid: 'uid-1' },
    )
    expect(groups.get('de').map((d) => d.data().token)).toEqual(['other'])
  })

  it('never excludes on a null uid', () => {
    // Documents written before `uid` existed have none; they must still be
    // notified rather than matched against an absent author.
    const groups = groupTokensByLang(
      [tokenDoc({ token: 'legacy', lang: 'de', uid: null })],
      { excludeUid: null },
    )
    expect(groups.get('de')).toHaveLength(1)
  })

  it('skips documents with no token', () => {
    expect(groupTokensByLang([tokenDoc({ lang: 'de' })]).size).toBe(0)
  })
})

describe('the notification copy', () => {
  it('exists in both languages for every kind', () => {
    for (const kind of Object.keys(COPY)) {
      for (const lang of ['de', 'en']) {
        expect(COPY[kind][lang].title).toBeTruthy()
        expect(COPY[kind][lang].body).toBeTruthy()
      }
    }
  })

  it('never names the memory it is about', () => {
    // Titles and captions are encrypted. A push carrying one would put it on a
    // lock screen and in Google's hands, which is the one thing the
    // client-composed version did.
    const text = JSON.stringify(COPY)
    expect(text).not.toMatch(/\{\{|\$\{/)
  })

  it('counts memories in the reader\'s language, singular and plural', () => {
    const one = (lang, count) => anniversaryCopy(lang, { count, years: [2023], thisYear: 2026 })
    expect(one('de', 1).body).toBe('Ihr habt 1 Erinnerung aus dem Jahr 2023.')
    expect(one('de', 4).body).toBe('Ihr habt 4 Erinnerungen aus dem Jahr 2023.')
    expect(one('en', 1).body).toBe('You have 1 memory from 2023.')
    expect(one('en', 4).body).toBe('You have 4 memories from 2023.')
  })

  it('says how long ago one year was, and sums up several', () => {
    const copy = (lang, years, count = 3) => anniversaryCopy(lang, { count, years, thisYear: 2026 })
    expect(copy('en', [2025]).title).toBe('📷 A year ago today…')
    expect(copy('en', [2023]).title).toBe('📷 3 years ago today…')
    expect(copy('de', [2025]).title).toBe('📷 Heute vor einem Jahr…')
    expect(copy('de', [2022]).title).toBe('📷 Heute vor 4 Jahren…')
    expect(copy('en', [2025, 2021])).toEqual({ title: '📷 On this day…', body: 'You have 3 memories from 2 past years.' })
    expect(copy('de', [2025, 2021])).toEqual({ title: '📷 An diesem Tag…', body: 'Ihr habt 3 Erinnerungen aus 2 vergangenen Jahren.' })
  })
})

describe('chunk', () => {
  it('splits into batches of at most the given size', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  })

  it('returns nothing for an empty list', () => {
    expect(chunk([], 500)).toEqual([])
  })
})
