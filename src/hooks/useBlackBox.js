import { useState, useEffect, useCallback } from 'react'
import { db } from '../config/firebase'
import {
  addBox,
  deleteBox,
  getBoxContent,
  setUnlockDate,
  subscribeBoxes,
  subscribeOpenBoxes,
  updateBox,
} from '../services/blackbox'

// A capsule is two documents, the card's metadata and the sealed letter — see
// services/blackbox.js.

// What a legacy capsule's first deadline is set to, and how far each check-in
// pushes it out. A year is long enough not to nag someone living their life, and
// short enough that a capsule reaches its family in good time.
export const LEGACY_GRACE_MONTHS = 12

/** `date` plus n months, clamped so 31 January + 1 month is not 3 March. */
export function addMonths(date, months) {
  const d = new Date(date)
  const targetDay = d.getDate()
  d.setMonth(d.getMonth() + months)
  if (d.getDate() < targetDay) d.setDate(0)
  return d
}

/**
 * The family's capsules. An admin gets all of them; a viewer (`openOnly`) the
 * ones that have opened, which is all the rules let a viewer read.
 */
export function useBlackBox(familyId, encryptionKey, { openOnly = false } = {}) {
  const [boxes, setBoxes] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!familyId || !db) {
      setLoading(false)
      return
    }

    const subscribe = openOnly ? subscribeOpenBoxes : subscribeBoxes
    return subscribe(familyId, encryptionKey, (list) => {
      setBoxes(list)
      setLoading(false)
    }, (err) => {
      if (import.meta.env.DEV) console.error('useBlackBox snapshot error:', err)
      setLoading(false)
    })
  }, [familyId, encryptionKey, openOnly])

  const fetchContent = useCallback(
    async (box) => (db ? getBoxContent(encryptionKey, box) : null),
    [encryptionKey]
  )

  /**
   * Check in on a legacy capsule: its deadline becomes a grace window from
   * today, or stays where it is if it already lies further out.
   *
   * This is the whole dead-man's switch: the capsule opens on its own unless
   * someone keeps checking in. The deadline used to be pushed out from itself,
   * so every check-in stacked another year and a few casual taps put it out of
   * reach for good: the rules only let it move forward. Measuring from today
   * keeps the promise of "a year after you last checked in", and checking in
   * twice changes nothing.
   */
  const checkIn = async (box, months = LEGACY_GRACE_MONTHS) => {
    const current = box.unlockDate?.toDate ? box.unlockDate.toDate() : null
    const target = addMonths(new Date(), months)
    if (current && current >= target) return
    await setUnlockDate(box.id, target)
  }

  return {
    boxes,
    loading,
    addBox: (box) => addBox(familyId, encryptionKey, box),
    updateBox: (id, updates) => updateBox(encryptionKey, id, updates),
    deleteBox: (id) => deleteBox(id),
    fetchContent,
    checkIn,
  }
}

/**
 * Has this capsule opened?
 *
 * Presentation only — firestore.rules is what actually withholds the letter. A
 * legacy capsule needs no special case any more: it is a capsule whose date
 * keeps being pushed forward, so when the pushing stops, the date arrives.
 */
/**
 * May this person check in on the capsule? Only who sealed it; anyone among
 * the admins for a capsule from before that was recorded. firestore.rules
 * holds the same line.
 */
export function mayCheckIn(box, uid) {
  return !box.createdBy || box.createdBy === uid
}

export function isUnlocked(box) {
  if (!box.unlockDate) return false
  const unlock = box.unlockDate.toDate ? box.unlockDate.toDate() : new Date(box.unlockDate)
  return unlock <= new Date()
}

/** Days until a capsule opens; negative once it has. */
export function daysUntilUnlock(box, now = new Date()) {
  if (!box.unlockDate) return null
  const unlock = box.unlockDate.toDate ? box.unlockDate.toDate() : new Date(box.unlockDate)
  return Math.ceil((unlock - now) / 86_400_000)
}
