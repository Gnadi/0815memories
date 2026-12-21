/**
 * Tests for functions/anniversary.js — the date maths behind the daily
 * "on this day" push.
 *
 * It moved out of the browser (src/utils/anniversaryClient.js, which ran only
 * when an admin happened to open the app) and into a scheduled Cloud Function
 * that runs in UTC. That is the whole reason this file exists: "the same
 * calendar day three years ago" is a statement about a timezone, and the one
 * the scheduler runs in is not the one the family lives in.
 *
 * The module deliberately imports no firebase-admin, so it runs here as-is.
 */
import { describe, it, expect } from 'vitest'
import { anniversaryWindow, anniversaryWindows, countAnniversaries, zoneOffsetMs } from '../../functions/anniversary.js'
import { fakeAdminFirestore } from './fakeAdminFirestore.js'

const TZ = 'Europe/Berlin'

describe('zoneOffsetMs', () => {
  it('reports +1h in winter and +2h in summer', () => {
    expect(zoneOffsetMs(Date.UTC(2026, 0, 15, 12), TZ)).toBe(3600000)
    expect(zoneOffsetMs(Date.UTC(2026, 6, 15, 12), TZ)).toBe(7200000)
  })

  it('is exact to the millisecond', () => {
    // formatToParts has no millisecond field. Carrying the input's own
    // milliseconds across is what keeps the day boundary from landing a second
    // into the next day.
    expect(zoneOffsetMs(Date.UTC(2026, 6, 15, 12, 0, 0, 999), TZ)).toBe(7200000)
  })
})

describe('anniversaryWindow', () => {
  it('spans exactly the target day in the family timezone', () => {
    // 08:00 Berlin on 18 Sep 2026 — when the schedule fires.
    const { start, end, year } = anniversaryWindow(new Date('2026-09-18T06:00:00Z'), TZ, 3)
    expect(year).toBe(2023)
    // Summer time: midnight Berlin is 22:00 UTC the day before.
    expect(start.toISOString()).toBe('2023-09-17T22:00:00.000Z')
    expect(end.toISOString()).toBe('2023-09-18T21:59:59.999Z')
    expect(end - start).toBe(24 * 60 * 60 * 1000 - 1)
  })

  it('shifts with winter time', () => {
    const { start, end } = anniversaryWindow(new Date('2026-01-15T07:00:00Z'), TZ, 3)
    expect(start.toISOString()).toBe('2023-01-14T23:00:00.000Z')
    expect(end.toISOString()).toBe('2023-01-15T22:59:59.999Z')
  })

  it('takes the calendar day from the timezone, not from UTC', () => {
    // 00:30 Berlin on 1 March — still 28 February in UTC. The window has to
    // follow the family's date, or the reminder lands a day late.
    const { start } = anniversaryWindow(new Date('2026-02-28T23:30:00Z'), TZ, 3)
    expect(start.toISOString()).toBe('2023-02-28T23:00:00.000Z')
  })

  it('still produces a 24-hour window on a DST changeover day', () => {
    // 29 March 2026 is a spring-forward day in Berlin; the target day, 29 March
    // 2023, is not — so the window is a plain 24 hours of the target day.
    const { start, end } = anniversaryWindow(new Date('2026-03-29T06:00:00Z'), TZ, 3)
    expect(start.toISOString()).toBe('2023-03-28T22:00:00.000Z')
    expect(end.toISOString()).toBe('2023-03-29T21:59:59.999Z')
  })

  it('covers the short day when the target day is the one that springs forward', () => {
    // 26 March 2023 lost an hour in Berlin: 02:00 never happened. The window is
    // 23 hours long, and that is correct — nothing can be dated inside the gap.
    const { start, end } = anniversaryWindow(new Date('2026-03-26T06:00:00Z'), TZ, 3)
    expect(start.toISOString()).toBe('2023-03-25T23:00:00.000Z')
    expect(end.toISOString()).toBe('2023-03-26T21:59:59.999Z')
    expect(end - start).toBe(23 * 60 * 60 * 1000 - 1)
  })
})

describe('the 29th of February', () => {
  // 08:00 Berlin, in winter: UTC+1.
  const at = (iso) => new Date(`${iso}T07:00:00Z`)

  it('is remembered on the 28th in a year without one', () => {
    // 28 Feb 2027, one year after nothing and three after 2024's leap day.
    const window = anniversaryWindow(at('2027-02-28'), TZ, 3)
    expect(window.start.toISOString()).toBe('2024-02-27T23:00:00.000Z')
    expect(window.end.toISOString()).toBe('2024-02-29T22:59:59.999Z')
    // A plain year back: only the 28th.
    expect(anniversaryWindow(at('2027-02-28'), TZ, 1).end.toISOString()).toBe('2026-02-28T22:59:59.999Z')
  })

  it('has no counterpart in a year without one, so 1 March is not remembered twice', () => {
    expect(anniversaryWindow(at('2028-02-29'), TZ, 3)).toBeNull()
    expect(anniversaryWindow(at('2028-02-29'), TZ, 4).year).toBe(2024)
    const march = anniversaryWindow(at('2028-03-01'), TZ, 3)
    expect(march.start.toISOString()).toBe('2025-02-28T23:00:00.000Z')
    expect(march.end.toISOString()).toBe('2025-03-01T22:59:59.999Z')
  })
})

describe('anniversaryWindows', () => {
  it('covers every year back, from one year ago', () => {
    const windows = anniversaryWindows(new Date('2026-09-18T06:00:00Z'), TZ, 5)
    expect(windows.map((w) => w.year)).toEqual([2025, 2024, 2023, 2022, 2021])
  })

  it('skips the years without the day', () => {
    const years = anniversaryWindows(new Date('2028-02-29T07:00:00Z'), TZ, 8).map((w) => w.year)
    expect(years).toEqual([2024, 2020])
  })
})

describe('countAnniversaries', () => {
  it('sums each family over the years, and names the years newest first', async () => {
    const db = fakeAdminFirestore({
      'memories/a1': { familyId: 'fam-a', date: new Date('2025-09-18T10:00:00Z') },
      'memories/a2': { familyId: 'fam-a', date: new Date('2021-09-18T10:00:00Z') },
      'memories/a3': { familyId: 'fam-a', date: new Date('2021-09-18T12:00:00Z') },
      'memories/a-other-day': { familyId: 'fam-a', date: new Date('2024-09-19T10:00:00Z') },
      'memories/b1': { familyId: 'fam-b', date: new Date('2024-09-18T10:00:00Z') },
    })
    const found = await countAnniversaries(db, anniversaryWindows(new Date('2026-09-18T06:00:00Z'), TZ, 10))
    expect(Object.fromEntries(found)).toEqual({
      'fam-a': { count: 3, years: [2025, 2021] },
      'fam-b': { count: 1, years: [2024] },
    })
  })
})

