/**
 * Date maths for the anniversary reminder, kept free of firebase-admin so the
 * app's test suite can import it directly.
 *
 * The scheduler runs in UTC, the families do not. "A year ago today" has to
 * mean a calendar day in the family's timezone, or a memory dated at midnight
 * lands in the wrong window twice a year.
 */

// How far back the reminder looks, one query per year. It used to look exactly
// three years back, so a family with less than three years of memories never
// heard of an anniversary at all. Memories can be dated long before the app
// (an old photo posted today), hence a century; a year with nothing in it costs
// one read.
export const ANNIVERSARY_MAX_YEARS = 100

const isLeapYear = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/**
 * How far `timeZone` is ahead of UTC at the given instant, in milliseconds.
 * Formats the instant as wall-clock time in the zone and compares it with the
 * same wall clock read as UTC.
 */
export function zoneOffsetMs(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs))

  const p = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  // 'en-US' with hour12: false renders midnight as 24, which Date.UTC would
  // roll into the next day.
  const hour = p.hour === '24' ? 0 : Number(p.hour)
  // formatToParts has no millisecond field, so the milliseconds of the input
  // are carried over — without them every offset comes out up to 999ms short.
  const ms = ((utcMs % 1000) + 1000) % 1000
  const asUtc =
    Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), hour, Number(p.minute), Number(p.second)) + ms
  return asUtc - utcMs
}

/** The UTC instant of a wall-clock time in `timeZone`. */
export function zonedTimeToUtc(y, m, d, hh, mm, ss, ms, timeZone) {
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss, ms)
  // Two passes: the first uses the offset at the wrong instant, which is only
  // wrong on the two days a year when the offset changes mid-day. The second
  // reads the offset at (almost) the right instant and settles it.
  let utc = wall - zoneOffsetMs(wall, timeZone)
  utc = wall - zoneOffsetMs(utc, timeZone)
  return new Date(utc)
}

/** The calendar date in `timeZone` at the given instant. */
export function zonedDateParts(now, timeZone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  )
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day) }
}

/**
 * The inclusive [start, end] instants of the same calendar day `yearsAgo`
 * years before `now`, as that day ran in `timeZone`, or null when that year
 * had no such day.
 *
 * A 29 February is remembered on 28 February in the years without one, and a
 * 29 February today has no counterpart in a year without one. JS used to roll
 * that day to 1 March, so in a leap year 1 March was remembered twice (on the
 * 29th and on the 1st), and in other years a 29 February never.
 */
export function anniversaryWindow(now, timeZone, yearsAgo) {
  const { year, month, day } = zonedDateParts(now, timeZone)
  const targetYear = year - yearsAgo
  if (month === 2 && day === 29 && !isLeapYear(targetYear)) return null
  const lastDay = month === 2 && day === 28 && !isLeapYear(year) && isLeapYear(targetYear) ? 29 : day
  return {
    start: zonedTimeToUtc(targetYear, month, day, 0, 0, 0, 0, timeZone),
    end: zonedTimeToUtc(targetYear, month, lastDay, 23, 59, 59, 999, timeZone),
    year: targetYear,
  }
}

/** The windows of today's anniversaries, one a year back to ANNIVERSARY_MAX_YEARS. */
export function anniversaryWindows(now, timeZone, maxYears = ANNIVERSARY_MAX_YEARS) {
  const windows = []
  for (let yearsAgo = 1; yearsAgo <= maxYears; yearsAgo++) {
    const window = anniversaryWindow(now, timeZone, yearsAgo)
    if (window) windows.push(window)
  }
  return windows
}

/**
 * How many memories each family has in `window`, from one query.
 *
 * This used to be one query per family, one after another: every family cost
 * at least one billed read a day even when nothing matched, and the run grew
 * with the number of families. A single range on `date` — which the automatic
 * single-field index serves — reads only the memories that match, and
 * `select('familyId')` brings back nothing else of them.
 *
 * `date` and `familyId` are the two fields that are never encrypted; the
 * server can only do this because of that.
 *
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {{ start: Date, end: Date }} window  inclusive at both ends
 * @returns {Promise<Map<string, number>>} familyId → count, families with none omitted
 */
export async function countAnniversaryMemories(db, window) {
  const snapshot = await db
    .collection('memories')
    .where('date', '>=', window.start)
    .where('date', '<=', window.end)
    .select('familyId')
    .get()
  const counts = new Map()
  for (const doc of snapshot.docs) {
    const familyId = doc.get('familyId')
    if (typeof familyId === 'string' && familyId) counts.set(familyId, (counts.get(familyId) ?? 0) + 1)
  }
  return counts
}

/**
 * Every family's memories on today's anniversaries: familyId → the count and
 * the years they are from, newest first. Families with none are omitted.
 *
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {{ start: Date, end: Date, year: number }[]} windows
 * @returns {Promise<Map<string, { count: number, years: number[] }>>}
 */
export async function countAnniversaries(db, windows) {
  const perYear = await Promise.all(windows.map((window) => countAnniversaryMemories(db, window)))
  const families = new Map()
  perYear.forEach((counts, i) => {
    for (const [familyId, count] of counts) {
      const entry = families.get(familyId) ?? { count: 0, years: [] }
      entry.count += count
      entry.years.push(windows[i].year)
      families.set(familyId, entry)
    }
  })
  for (const entry of families.values()) entry.years.sort((a, b) => b - a)
  return families
}
