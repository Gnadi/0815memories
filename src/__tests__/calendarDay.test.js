/* Calendar days are stored at midnight UTC and were read in local time, so
   west of UTC every memory, birthday and capsule date showed the day before,
   and just after midnight in Europe a new memory defaulted to yesterday. These
   run in time zones on both sides of UTC; the test process otherwise runs in
   whatever zone the machine has, which in CI is UTC and hides all of it.

   Vitest runs each file in a forked process, so changing TZ here does not
   reach other files; it is put back after each test all the same. */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { isCalendarDay, toCalendarDate, dayFromStored, storedFromDay, storedFromParts, localToday } from '../utils/calendarDay'
import { isOnThisDay } from '../utils/helpers'
import { onThisDayRanges, yearRange } from '../services/timeline'
import { entryDate } from '../utils/journalContent'

const env = globalThis.process.env
const originalTz = env.TZ
afterEach(() => {
  if (originalTz === undefined) delete env.TZ
  else env.TZ = originalTz
})

const ZONES = ['America/Los_Angeles', 'UTC', 'Europe/Berlin', 'Pacific/Auckland']
const stamp = (date) => ({ toDate: () => date })

describe.each(ZONES)('in %s', (zone) => {
  const inZone = () => { env.TZ = zone }

  it('reads a stored day as that day', () => {
    inZone()
    const d = toCalendarDate(stamp(storedFromDay('2026-03-05')))
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 2, 5])
    expect(dayFromStored(stamp(storedFromDay('2026-03-05')))).toBe('2026-03-05')
  })

  it('reads 1 January as the new year, not the old one', () => {
    inZone()
    expect(toCalendarDate(storedFromDay('2026-01-01')).getFullYear()).toBe(2026)
  })

  it('takes the shapes a stored date arrives in', () => {
    inZone()
    const stored = storedFromDay('2020-02-29')
    for (const value of [stored, stamp(stored), { seconds: stored.getTime() / 1000, nanoseconds: 0 }, '2020-02-29', stored.getTime()]) {
      expect(dayFromStored(value)).toBe('2020-02-29')
    }
  })

  it('leaves a moment in time as it is', () => {
    inZone()
    const moment = new Date('2026-05-10T14:23:11.500Z')
    expect(toCalendarDate(stamp(moment)).getTime()).toBe(moment.getTime())
  })

  it('reads nothing as nothing', () => {
    inZone()
    for (const value of [null, undefined, '', 'not a date', new Date(NaN)]) expect(toCalendarDate(value)).toBeNull()
    expect(dayFromStored(null)).toBe('')
  })

  it('round-trips a day through what is stored', () => {
    inZone()
    for (const day of ['2026-01-01', '2026-03-29', '2026-10-25', '2026-12-31', '0202-06-15']) {
      expect(dayFromStored(storedFromDay(day))).toBe(day)
    }
    expect(storedFromParts(2026, 3, 5).getTime()).toBe(storedFromDay('2026-03-05').getTime())
    expect(dayFromStored(storedFromParts(50, 6, 15))).toBe('0050-06-15')
  })

  it('reads back a day it was given as a local midnight', () => {
    inZone()
    // What the reading functions hand on; read again, it is still the same day.
    expect(dayFromStored(toCalendarDate(storedFromDay('2026-07-04')))).toBe('2026-07-04')
  })

  it('formats a memory with the day it was posted for', async () => {
    inZone()
    // Formatters are kept per language (utils/dateFormat.js) and keep the
    // zone they were made in, so each zone gets the module afresh.
    vi.resetModules()
    const { formatDate: format } = await import('../utils/helpers')
    expect(format(stamp(storedFromDay('2026-03-05')))).toMatch(/\b5\b/)
  })

  it('finds a memory on its own day in the years after', () => {
    inZone()
    const memory = stamp(storedFromDay('2019-12-06'))
    expect(isOnThisDay(memory, new Date(2026, 11, 6, 9))).toBe(true)
    expect(isOnThisDay(memory, new Date(2026, 11, 5, 23))).toBe(false)
  })

  it('queries the stored days of a year and of this day', () => {
    inZone()
    const [start, end] = yearRange(2026)
    expect(start.getTime()).toBe(storedFromDay('2026-01-01').getTime())
    expect(end.getTime()).toBe(storedFromDay('2027-01-01').getTime())
    const [range] = onThisDayRanges(new Date(2026, 11, 6, 9), [2019])
    expect(range.start.getTime()).toBe(storedFromDay('2019-12-06').getTime())
    expect(range.end.getTime()).toBe(storedFromDay('2019-12-07').getTime())
  })

  it('has no 29 February outside a leap year', () => {
    inZone()
    expect(onThisDayRanges(new Date(2028, 1, 29, 12), [2027, 2024]).map((r) => r.year)).toEqual([2024])
  })

  it('reads a journal entry with its day', () => {
    inZone()
    expect(entryDate({ date: stamp(storedFromDay('2026-01-01')) }).getFullYear()).toBe(2026)
  })
})

describe('localToday', () => {
  it('is the day on this device, not in UTC', () => {
    // 00:30 in Berlin on 1 June is still 31 May in UTC: the old default.
    env.TZ = 'Europe/Berlin'
    expect(localToday(new Date('2026-05-31T22:30:00Z'))).toBe('2026-06-01')
    env.TZ = 'America/Los_Angeles'
    expect(localToday(new Date('2026-06-01T03:00:00Z'))).toBe('2026-05-31')
  })
})

describe('isCalendarDay', () => {
  it('takes the days that exist and refuses the ones Date would roll over', () => {
    expect(isCalendarDay(2041, 2, 28)).toBe(true)
    expect(isCalendarDay(2040, 2, 29)).toBe(true)
    expect(isCalendarDay(2041, 12, 31)).toBe(true)
    // 30 February used to be sealed as 2 March without a word.
    expect(isCalendarDay(2041, 2, 30)).toBe(false)
    expect(isCalendarDay(2041, 2, 29)).toBe(false)
    expect(isCalendarDay(2041, 4, 31)).toBe(false)
    expect(isCalendarDay(2041, 13, 1)).toBe(false)
    expect(isCalendarDay(2041, 0, 1)).toBe(false)
    expect(isCalendarDay(2041, 1, 0)).toBe(false)
    expect(isCalendarDay(2041, 1, 1.5)).toBe(false)
    expect(isCalendarDay(NaN, 1, 1)).toBe(false)
  })
})
