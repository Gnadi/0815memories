import { useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { encryptFamilyMoments } from '../../services/momentEncryption'
import { encryptFamilyJournals, encryptFamilyMediaTitles } from '../../services/legacyTextEncryption'
import { devError } from '../../utils/devLog'

// Families whose moments this tab has already looked at: the counts that say
// there is nothing to do cost two reads, and a tab only needs to pay them once.
const checked = new Set()

// The media titles of memories and moments are found only by reading every
// one of them (services/legacyTextEncryption.js), so a device that has done it
// for a family remembers, and does not read them all again in every tab.
const mediaTitlesKey = (familyId) => `kaydo-media-titles-encrypted:${familyId}`

function mediaTitlesDone(familyId) {
  try {
    return window.localStorage.getItem(mediaTitlesKey(familyId)) === '1'
  } catch {
    return false
  }
}

function rememberMediaTitlesDone(familyId) {
  try {
    window.localStorage.setItem(mediaTitlesKey(familyId), '1')
  } catch {
    // Private mode or a full store: the next tab reads them again, harmlessly.
  }
}

async function encryptLegacyText(familyId, key, shouldStop) {
  const options = { shouldStop }
  const moments = await encryptFamilyMoments(familyId, key, options)
  const journals = await encryptFamilyJournals(familyId, key, options)
  let failed = moments.failed + journals.failed
  if (!shouldStop() && !mediaTitlesDone(familyId)) {
    const media = await encryptFamilyMediaTitles(familyId, key, options)
    if (media.failed === 0 && !media.stopped) rememberMediaTitlesDone(familyId)
    failed += media.failed
  }
  return { failed }
}

/**
 * Encrypts what the family stored in clear before it was encrypted, once per
 * tab, in the background: the text of moments (services/momentEncryption.js),
 * and the title, mood and volume of journal entries and the titles of videos
 * and voice memos (services/legacyTextEncryption.js). Rendered for admins only
 * (App.jsx), since only they can write any of it. Shows nothing: everything
 * looks the same before and after.
 */
export default function MomentTextEncryption() {
  const { familyId, encryptionKey, isAdmin, isDemo } = useAuth()

  useEffect(() => {
    if (!isAdmin || isDemo || !familyId || !encryptionKey || checked.has(familyId)) return
    let stopped = false
    let done = false
    checked.add(familyId)
    encryptLegacyText(familyId, encryptionKey, () => stopped)
      .then(({ failed }) => {
        done = true
        // What it could not encrypt is left for the next tab.
        if (failed > 0) checked.delete(familyId)
      })
      .catch((err) => {
        done = true
        checked.delete(familyId)
        devError('Could not encrypt the family\'s text from before', err)
      })
    return () => {
      stopped = true
      // A run cut short is left to the next mount, which StrictMode makes at
      // once in development. Each moment is its own transaction, so two runs
      // overlapping for a moment cannot both write one.
      if (!done) checked.delete(familyId)
    }
  }, [familyId, encryptionKey, isAdmin, isDemo])

  return null
}
