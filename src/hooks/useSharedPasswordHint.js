import { useEffect, useState } from 'react'
import { hasSharedPassword } from '../services/sharedPassword'

// How long "Not now" keeps the hint away on this device. Shorter than the
// login photo's month: without a password nobody else can get in at all.
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000
const snoozeKey = (familyId) => `kaydo_shared_password_hint:${familyId}`
const setKey = (familyId) => `kaydo_shared_password_set:${familyId}`

function read(key) {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage blocked: it holds for this visit only.
  }
}

/**
 * Remembers on this device that the family has a shared password, so the home
 * page does not ask the server again. Called wherever an admin sets one.
 */
export function markSharedPasswordSet(familyId) {
  if (familyId) write(setKey(familyId), '1')
}

/**
 * Whether to tell an admin that the family has no shared password yet.
 *
 * A new family has none, and until it has one nobody but its admins can get
 * in. Setting it was only possible under the settings, which few founders
 * found. Whether there is one only the server can say (see
 * sharedPasswordStatus in functions/index.js), so it is asked once per visit
 * of the home page until the answer is yes, which this device then keeps: a
 * password can be changed, never removed. "Not now" keeps the hint away from
 * this device for a week, and asks nothing in that time.
 *
 * @returns {{ show: boolean, snooze: () => void }}
 */
export function useSharedPasswordHint(familyId, enabled) {
  const [snoozed, setSnoozed] = useState(() => Number(read(snoozeKey(familyId))) > Date.now())
  const [missing, setMissing] = useState(false)
  const known = read(setKey(familyId)) === '1'

  useEffect(() => {
    if (!enabled || !familyId || snoozed || known) return
    let active = true
    hasSharedPassword(familyId)
      .then((set) => {
        if (!active) return
        if (set) markSharedPasswordSet(familyId)
        setMissing(!set)
      })
      // Offline or refused: no hint, rather than one that may be wrong.
      .catch(() => {})
    return () => { active = false }
  }, [familyId, enabled, snoozed, known])

  const snooze = () => {
    write(snoozeKey(familyId), String(Date.now() + SNOOZE_MS))
    setSnoozed(true)
  }

  return { show: !!enabled && missing && !snoozed && !known, snooze }
}
