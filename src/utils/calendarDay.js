// Calendar days — the date of a memory, a journal entry, a birthday, the day
// a capsule opens — as opposed to moments in time.
//
// A date input gives a day, `YYYY-MM-DD`, and the app has always stored it as
// midnight UTC of that day (`new Date('YYYY-MM-DD')`). Everything that showed
// or compared it did so in the device's time zone, so west of UTC every day
// read as the one before: a capsule sealed "until March 5" was confirmed as
// March 4, and a memory of 10 May sat on 9 May in the feed.
//
// The stored form stays as it is, so years of documents keep their meaning.
// What changes is the reading: a value at exactly midnight UTC is taken as the
// day it names. A real moment in time lands on that exact millisecond almost
// never, and when it does it reads as that day, which is still right for UTC.
// Every other value — a server timestamp on an entry saved without a date —
// is a moment, and reads in local time as before.

const pad = (n) => String(n).padStart(2, '0')
// A date input wants four digits: a mistyped year 0202 is still a year.
const ymd = (d) => `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function asDate(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value.toDate === 'function') return value.toDate()
  // A Timestamp that lost its prototype on the way, as JSON or in the demo.
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000 + Math.floor((value.nanoseconds ?? 0) / 1e6))
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

const isUtcMidnight = (d) =>
  d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0

/**
 * A stored date as a Date whose *local* year, month and day are the day it
 * names, for code that reads getFullYear()/getMonth()/getDate() or formats in
 * local time. A moment in time comes back unchanged. Null for nothing.
 *
 * @param {Date|{toDate:()=>Date}|{seconds:number}|string|number|null|undefined} value
 * @returns {Date|null}
 */
export function toCalendarDate(value) {
  const d = asDate(value)
  if (!d) return null
  if (!isUtcMidnight(d)) return d
  // Set all at once, because `new Date(y, m, d)` reads a year below 100 as 1900 + y.
  const local = new Date(2000, 0, 1)
  local.setFullYear(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  return local
}

/** The `YYYY-MM-DD` a date input shows for a stored date, or '' for none. */
export function dayFromStored(value) {
  const d = toCalendarDate(value)
  return d ? ymd(d) : ''
}

/** How a day from a date input is stored: midnight UTC of that day. */
export function storedFromDay(day) {
  return new Date(`${day}T00:00:00.000Z`)
}

/** The same, for a day given as numbers (month 1-12). */
/**
 * Whether year, month (1–12) and day name a day that exists. Date takes 30
 * February without complaint and makes it 2 March, which a form would then
 * show and store as if it had been typed.
 */
export function isCalendarDay(year, month, day) {
  if (![year, month, day].every(Number.isInteger) || month < 1 || month > 12 || day < 1) return false
  const d = new Date(0)
  d.setUTCFullYear(year, month - 1, day)
  // A day past the month's end rolls into the next month: 30 February is 2 March.
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

export function storedFromParts(year, month, day) {
  const d = new Date(0)
  d.setUTCFullYear(year, month - 1, day)
  return d
}

/** Today on this device, as a date input wants it. */
export function localToday(now = new Date()) {
  return ymd(now)
}
