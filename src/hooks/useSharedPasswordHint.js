import { useEffect, useState } from 'react'
import { db } from '../config/firebase'
import { subscribeFamily } from '../services/family'

// How long "Not now" keeps the hint away on this device. Shorter than the
// login photo's month: without a password nobody else can get in at all.
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000
const snoozeKey = (familyId) => `kaydo_shared_password_hint:${familyId}`

function snoozedUntil(familyId) {
  try {
    return Number(window.localStorage.getItem(snoozeKey(familyId))) || 0
  } catch {
    return 0
  }
}

/**
 * Whether to tell an admin that the family has no shared password yet.
 *
 * A new family has none, and until it has one nobody but its admins can get
 * in; the welcome steps that set it can be skipped. The family document says
 * so: it is founded with `needsSharedPassword`, and setSharedPassword removes
 * that with the first password. The home page already listens to that
 * document (useLoginPhotoHint), and the SDK serves a second listener from the
 * same one, so this asks the server nothing. A family from before the mark
 * has none and is never asked, password or not. "Not now" keeps the hint away
 * from this device for a week.
 *
 * @returns {{ show: boolean, snooze: () => void }}
 */
export function useSharedPasswordHint(familyId, enabled) {
  const [family, setFamily] = useState(null)
  const [snoozed, setSnoozed] = useState(() => snoozedUntil(familyId) > Date.now())

  useEffect(() => {
    if (!enabled || !familyId || !db) return
    return subscribeFamily(familyId, setFamily, () => setFamily(null))
  }, [familyId, enabled])

  const snooze = () => {
    try {
      window.localStorage.setItem(snoozeKey(familyId), String(Date.now() + SNOOZE_MS))
    } catch {
      // Storage blocked: it goes for this visit only.
    }
    setSnoozed(true)
  }

  return { show: !!enabled && family?.needsSharedPassword === true && !snoozed, snooze }
}
