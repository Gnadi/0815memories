/**
 * Firebase Cloud Functions — Kaydo
 *
 * Push notifications (this file's first half) and access control (the second),
 * with the daily clean-up of printed-book files and the signing of media
 * uploads between them.
 * Everything runs in europe-west3, set once at the top: setGlobalOptions only
 * reaches v2 functions, and only those defined after the call.
 *
 * No credentials needed — Firebase injects the service account automatically
 * when running inside Cloud Functions.
 *
 * Deployment:
 *   npm install -g firebase-tools
 *   firebase login
 *   firebase use <your-project-id>
 *   cd functions && npm install && cd ..
 *   firebase deploy --only functions
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { setGlobalOptions } from 'firebase-functions/v2'
import { defineBoolean, defineInt, defineSecret, defineString } from 'firebase-functions/params'
import { getAuth } from 'firebase-admin/auth'
import bcrypt from 'bcryptjs'
import { randomUUID } from 'node:crypto'
import { initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { getStorage } from 'firebase-admin/storage'
import { adminUidsOf, syncClaimsForFamily } from './adminClaims.js'
import { anniversaryWindows, countAnniversaries, zonedDateParts } from './anniversary.js'
import { bestOfCopy, bestOfUrl, countMonthMedia, familiesWithBestOf, previousMonthWindow } from './bestOf.js'
import { purgeExpiredPrintFiles } from './printFiles.js'
import { DEFAULT_PRINT_RESERVATIONS_PER_WINDOW, reservePrintUpload as reserveUpload, ReservationError } from './printReservations.js'
import { createCheckout, CheckoutError, PEECHO_PROD, firebaseDownloadUrl } from './peechoCheckout.js'
import { printFileShape } from './printFileShape.js'
import { signUpload as signMediaUpload, SigningError } from './mediaSigning.js'
import { cloudinarySizer, syncMediaSizes } from './mediaSizes.js'
import { LEGACY_REFS_PER_DAY, MEDIA_COLLECTIONS, trackMediaRefs } from './mediaRefs.js'
import { cloudinaryDestroyer, purgeMedia } from './mediaPurge.js'
import { cloudinaryLister, inventoryLegacyMedia } from './mediaInventory.js'
import { mirrorFamily } from './slugs.js'
import { givenUp } from './retries.js'
import { MembershipError, deleteFcmTokens, deleteMyAccount as deleteAccount, redeemInvite, removeAdmin, requireRecentLogin } from './membership.js'
import { cancelDeletion, deleteFamily, DeletionError, familiesToDelete, familyDeadline, requestDeletion } from './familyDeletion.js'
import { PasswordChangeError, checkViewerLogin, forgetViewerDevices, replaceSharedPassword } from './viewerLogin.js'
import {
  COPY,
  MULTICAST_CHUNK,
  anniversaryCopy,
  announces,
  chunk,
  forEachAtMost,
  groupTokensByLang,
  isDeadToken,
} from './push.js'

// Before every function definition below — a v2 function keeps whatever region
// was in force when it was defined, so a call further down would silently
// leave the ones above it in us-central1.
setGlobalOptions({ region: 'europe-west3', maxInstances: 10 })

// No credentials arg — Firebase injects them automatically in the Cloud Functions runtime
initializeApp()

// ---------------------------------------------------------------------------
// Shared by both halves of this file
// ---------------------------------------------------------------------------

// App Check keeps anonymous scripts off the callable endpoints. It needs a
// reCAPTCHA key wired into the client first, so it is opt-in via env until
// that is configured — see the follow-up section of the plan. The rate limiter
// further down does not depend on it.
const ENFORCE_APP_CHECK = process.env.ENFORCE_APP_CHECK === 'true'

// Mirrored by SettingsPanel, which says so before the round trip.
const MIN_SHARED_PASSWORD_LENGTH = 8

// ---------------------------------------------------------------------------
// Push notifications
//
// The text is composed here rather than by the client. Two reasons: memory
// titles and moment captions are encrypted, so putting one in a push payload
// would hand Google the plaintext the rest of the app goes to some length to
// withhold; and a client-supplied payload is a broadcast channel whose content
// nothing validates.
//
// The trade is that the server has to know the language. Each device records
// its own in its fcmTokens document, and the tokens are grouped by it below.
// ---------------------------------------------------------------------------

const ANNIVERSARY_TIMEZONE = 'Europe/Berlin'

/**
 * Send one notification to every device registered for a family.
 *
 * @param {string} familyId
 * @param {(lang: 'de'|'en') => {title: string, body: string, url: string}} build
 * @param {{ excludeUid?: string|null }} [options]
 * @returns {Promise<{ devices: number, sent: number, failed: number }>}
 */
async function sendToFamily(familyId, build, { excludeUid = null } = {}) {
  const stats = { devices: 0, sent: 0, failed: 0 }
  if (!familyId) return stats

  const snapshot = await getFirestore()
    .collection('fcmTokens')
    .where('familyId', '==', familyId)
    .get()

  const byLang = groupTokensByLang(snapshot.docs, { excludeUid })
  if (byLang.size === 0) return stats

  const messaging = getMessaging()

  for (const [lang, group] of byLang) {
    const { title, body, url } = build(lang)
    stats.devices += group.length

    for (const batch of chunk(group, MULTICAST_CHUNK)) {
      // Data-only: src/sw.js owns the notification's appearance, and a
      // `notification` block would have the browser draw its own on top.
      const response = await messaging.sendEachForMulticast({
        tokens: batch.map((d) => d.data().token),
        data: { title, body: body || '', url: url || '/' },
        webpush: { headers: { TTL: '86400', Urgency: 'normal' } },
      })

      stats.sent += response.successCount
      stats.failed += response.failureCount

      await Promise.allSettled(
        response.responses.map((r, i) =>
          r.success || !isDeadToken(r.error?.code) ? null : batch[i].ref.delete(),
        ),
      )
    }
  }

  console.log(
    `[push] family=${familyId} sent=${stats.sent} failed=${stats.failed} devices=${stats.devices}`,
  )
  return stats
}

// ── New memory / new moment ─────────────────────────────────────────────────

export const notifyOnMemory = onDocumentCreated('memories/{memoryId}', (event) => {
  const data = event.data?.data()
  if (!announces(data)) return
  return sendToFamily(
    data.familyId,
    (lang) => ({ ...COPY.memory[lang], url: `/memory/${event.params.memoryId}` }),
    { excludeUid: data.createdByUid },
  )
})

export const notifyOnMoment = onDocumentCreated('moments/{momentId}', (event) => {
  const data = event.data?.data()
  if (!announces(data)) return
  return sendToFamily(data.familyId, (lang) => ({ ...COPY.moment[lang], url: '/' }), {
    excludeUid: data.createdByUid,
  })
})

// ── "A year ago today" ─────────────────────────────────────────────────────

// Families pushed to at once by the scheduled notifications. One after the
// other, a send of a few hundred milliseconds each fit about a thousand
// families into the five minutes; ten at a time is well inside what FCM and
// one instance take.
const FAMILIES_AT_ONCE = 10

const pushFailed = (job) => (item, error) => {
  const familyId = Array.isArray(item) ? item[0] : item
  console.error(`[${job}] push failed for a family:`, loggable(familyId), error)
}

/**
 * Replaces the client-side daily check, which only ran when an admin happened
 * to open the app and needed a lock on the family document to keep two devices
 * from sending it twice.
 */
export const dailyAnniversaryCheck = onSchedule(
  // One query a year back, then one send per family that has something to
  // remember. The sends are the part that grows, so the default 60s stays too
  // tight.
  { schedule: '0 8 * * *', timeZone: ANNIVERSARY_TIMEZONE, timeoutSeconds: 300 },
  async () => {
    const now = new Date()
    const thisYear = zonedDateParts(now, ANNIVERSARY_TIMEZONE).year
    const families = await countAnniversaries(getFirestore(), anniversaryWindows(now, ANNIVERSARY_TIMEZONE))

    const { failed } = await forEachAtMost([...families], FAMILIES_AT_ONCE, ([familyId, found]) =>
      sendToFamily(familyId, (lang) => ({
        ...anniversaryCopy(lang, { ...found, thisYear }),
        url: '/timeline?filter=onthisday',
      })), pushFailed('anniversary'))

    console.log(`[anniversary] notified=${families.size - failed} failed=${failed}`)
  },
)

// ── "Best of September" ─────────────────────────────────────────────────────

/**
 * On the 1st, tell every family that posted enough last month that its best-of
 * is ready — see functions/bestOf.js. The best-of is put together by the app,
 * from photos only the family can decrypt; this only counts them. In the
 * evening, so an admin who opened the app during the day has usually made it
 * already, and the notification opens straight onto the story.
 */
export const monthlyBestOfCheck = onSchedule(
  // The month is read a page at a time (countMonthMedia); the memory is room
  // for the counts of every family and a page.
  { schedule: '0 18 1 * *', timeZone: ANNIVERSARY_TIMEZONE, timeoutSeconds: 300, memory: '512MiB' },
  async () => {
    const window = previousMonthWindow(new Date(), ANNIVERSARY_TIMEZONE)
    const families = familiesWithBestOf(await countMonthMedia(getFirestore(), window))

    const { failed } = await forEachAtMost(families, FAMILIES_AT_ONCE, (familyId) =>
      sendToFamily(familyId, (lang) => ({ ...bestOfCopy(lang, window), url: bestOfUrl(window.key) })),
    pushFailed('bestOf'))

    console.log(`[bestOf] month=${window.key} notified=${families.length - failed} failed=${failed}`)
  },
)

// ---------------------------------------------------------------------------
// Printed books — see functions/printFiles.js
// ---------------------------------------------------------------------------

/**
 * Delete print files once Peecho has had ample time to fetch them. They are
 * the one unencrypted copy of a family's photos Kaydo keeps, so they do not
 * stay a day longer than the order dialog promised.
 */
export const purgePrintFiles = onSchedule(
  { schedule: '30 3 * * *', timeZone: ANNIVERSARY_TIMEZONE, timeoutSeconds: 300 },
  async () => {
    const { checked, deleted, failed } = await purgeExpiredPrintFiles(getStorage().bucket())
    console.log(`[print] checked=${checked} deleted=${deleted} failed=${failed}`)
  },
)

const PRINT_UPLOADS_PER_30_DAYS = defineInt('PRINT_UPLOADS_PER_30_DAYS', {
  default: DEFAULT_PRINT_RESERVATIONS_PER_WINDOW,
  description: 'Print files one family may upload in 30 days (each one is up to 300 MB of the shared bucket)',
})

/**
 * Leave to upload one print file — see functions/printReservations.js. Without
 * the reservation it returns, storage.rules refuse the upload. Admin only.
 */
export const reservePrintUpload = onCall(
  { enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    try {
      return await reserveUpload(
        { db: getFirestore(), limit: PRINT_UPLOADS_PER_30_DAYS.value(), randomId: randomUUID },
        request.auth?.uid,
        request.data,
      )
    } catch (error) {
      if (error instanceof ReservationError) throw new HttpsError(error.code, error.message)
      console.error('[print] reservation failed', error)
      throw new HttpsError('internal', 'Could not reserve the print upload')
    }
  },
)

// The merchant API key from Peecho's dashboard (Settings > API), held in
// Secret Manager: `firebase functions:secrets:set PEECHO_API_KEY`.
const PEECHO_API_KEY = defineSecret('PEECHO_API_KEY')
// https://test.www.peecho.com while trying it out — test orders are free and
// never shipped — then https://www.peecho.com. Asked for on the first deploy.
const PEECHO_API_BASE = defineString('PEECHO_API_BASE', {
  default: PEECHO_PROD,
  description: 'Peecho environment: https://test.www.peecho.com or https://www.peecho.com',
})

/**
 * A Peecho checkout link for a print file an admin has just uploaded — see
 * functions/peechoCheckout.js. Admin only; the key never leaves the server.
 */
export const createPrintCheckout = onCall(
  // The memory is for reading the print file (printFileShape): storage.rules
  // let a book of up to 300 MB through, and pdf-lib holds all of it.
  { enforceAppCheck: ENFORCE_APP_CHECK, secrets: [PEECHO_API_KEY], memory: '1GiB', timeoutSeconds: 120 },
  async (request) => {
    try {
      return await createCheckout(
        {
          db: getFirestore(),
          bucket: getStorage().bucket(),
          downloadUrl: (file) => firebaseDownloadUrl(file, process.env.FIREBASE_STORAGE_EMULATOR_HOST),
          shapeOf: printFileShape,
          fetch,
          apiKey: PEECHO_API_KEY.value(),
          apiBase: PEECHO_API_BASE.value().replace(/\/+$/, ''),
        },
        request.auth?.uid,
        request.data,
      )
    } catch (error) {
      if (error instanceof CheckoutError) throw new HttpsError(error.code, error.message)
      console.error('[print] checkout failed', error)
      throw new HttpsError('internal', 'Could not create the checkout')
    }
  },
)

// ---------------------------------------------------------------------------
// Media uploads — see functions/mediaSigning.js and docs/plan-media-lifecycle.md
// ---------------------------------------------------------------------------

// From Cloudinary's console (Settings > API Keys), both in Secret Manager:
// `firebase functions:secrets:set CLOUDINARY_API_SECRET`, and the same for
// CLOUDINARY_API_KEY. The key is not secret — it goes to the browser with every
// signature — but a string parameter without a default stops the emulator from
// loading any function, viewer login included, and a default would let a
// deploy go out without one.
const CLOUDINARY_API_SECRET = defineSecret('CLOUDINARY_API_SECRET')
const CLOUDINARY_API_KEY = defineSecret('CLOUDINARY_API_KEY')

// Generous on purpose: a family importing a holiday should never meet them.
// Each photo is two uploads, the original and its thumbnail. The storage limit
// depends on the Cloudinary plan, which every family shares.
const MEDIA_UPLOADS_PER_HOUR = defineInt('MEDIA_UPLOADS_PER_HOUR', {
  default: 600,
  description: 'Uploads one admin may be signed per hour',
})
const MEDIA_FAMILY_STORAGE_MB = defineInt('MEDIA_FAMILY_STORAGE_MB', {
  default: 10240,
  description: 'Cloudinary storage one family may use, in MB',
})
// The largest file Cloudinary accepts on the plan (10 MB for raw files on the
// free one, which every encrypted upload is). A file whose size is not looked
// up yet counts against the family's storage at this size; see checkQuota in
// functions/mediaSigning.js. The browser refuses larger files by the same
// limit, VITE_CLOUDINARY_MAX_UPLOAD_BYTES (src/constants/media.js): change
// both together.
const MEDIA_MAX_FILE_MB = defineInt('MEDIA_MAX_FILE_MB', {
  default: 10,
  description: "Cloudinary's largest file on the plan, in MB",
})

// Public ids and document paths reach the log from Cloudinary's answers and
// from documents clients wrote. Only the characters a public id has are kept,
// so none can forge a log line, and they go as arguments, never inside the
// message, which is a format string.
const loggable = (value) => String(value).replace(/[^A-Za-z0-9_./~:-]/g, '').slice(0, 300)

// For the triggers that retry — see functions/retries.js. True once an event
// has failed for long enough to stop, which it says in the log.
function abandoned(name, event) {
  if (!givenUp(event)) return false
  console.error(`[${name}] gave up on an event after retrying:`, loggable(event.document ?? ''))
  return true
}

// How many files from before the ledger one family can add to it a day; the
// reason for the default is in functions/mediaRefs.js.
const MEDIA_LEGACY_REFS_PER_DAY = defineInt('MEDIA_LEGACY_REFS_PER_DAY', {
  default: LEGACY_REFS_PER_DAY,
  description: 'New ledger entries for files from before the ledger, per family and day',
})

/**
 * Sign Cloudinary uploads for an admin, and record each file in the
 * `mediaAssets` ledger before it exists.
 */
export const signUpload = onCall(
  { enforceAppCheck: ENFORCE_APP_CHECK, secrets: [CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY] },
  async (request) => {
    try {
      return await signMediaUpload(
        {
          db: getFirestore(),
          apiKey: CLOUDINARY_API_KEY.value(),
          secret: CLOUDINARY_API_SECRET.value(),
          limits: {
            uploadsPerHour: MEDIA_UPLOADS_PER_HOUR.value(),
            familyBytes: MEDIA_FAMILY_STORAGE_MB.value() * 1024 * 1024,
            maxFileBytes: MEDIA_MAX_FILE_MB.value() * 1024 * 1024,
          },
        },
        request.auth?.uid,
        request.data,
      )
    } catch (error) {
      if (error instanceof SigningError) throw new HttpsError(error.code, error.message, error.details)
      console.error('[media] signing failed', error)
      throw new HttpsError('internal', 'Could not sign the upload')
    }
  },
)

/**
 * Attach files to the documents that use them, and let go of the ones a
 * document stopped using — see functions/mediaRefs.js.
 *
 * One trigger for every top-level collection rather than one per media
 * collection: a collection that starts carrying media is one line in
 * MEDIA_COLLECTIONS, not a new function to deploy. Writes elsewhere return
 * before reading anything.
 */
export const trackMediaReferences = onDocumentWritten({ document: '{collection}/{docId}', retry: true }, async (event) => {
  const { collection, docId } = event.params
  if (!MEDIA_COLLECTIONS.includes(collection)) return
  if (abandoned('media', event)) return
  const before = event.data?.before?.exists ? event.data.before.data() : null
  const after = event.data?.after?.exists ? event.data.after.data() : null
  if (JSON.stringify(before?.mediaRefs ?? null) === JSON.stringify(after?.mediaRefs ?? null)) return

  const stats = await trackMediaRefs({ db: getFirestore(), legacyPerDay: MEDIA_LEGACY_REFS_PER_DAY.value() }, { collection, docId, before, after })
  if (stats.attached || stats.detached || stats.ignored) {
    console.log('[media] references', loggable(`${collection}/${docId}`), JSON.stringify(stats))
  }
})

// The clean-up deletes for real only once this is set to false, after its
// logs have shown for a while that it would delete nothing still in use.
const MEDIA_PURGE_DRY_RUN = defineBoolean('MEDIA_PURGE_DRY_RUN', {
  default: true,
  description: 'Only report the Cloudinary files the daily clean-up would delete',
})
// The account's cloud name, as in the browser's VITE_CLOUDINARY_CLOUD_NAME.
// Without it no size is looked up, the clean-up can only report, and the
// inventory does not run.
const CLOUDINARY_CLOUD_NAME = defineString('CLOUDINARY_CLOUD_NAME', {
  default: '',
  description: 'Cloudinary cloud name, for deleting unused files',
})

/**
 * Once a day: look up the sizes of new files (functions/mediaSizes.js), then
 * delete the files nothing uses any more (functions/mediaPurge.js). The
 * deleting is a dry run until MEDIA_PURGE_DRY_RUN is false.
 */
export const purgeUnusedMedia = onSchedule(
  {
    schedule: '15 4 * * *',
    timeZone: ANNIVERSARY_TIMEZONE,
    timeoutSeconds: 540,
    secrets: [CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY],
  },
  async () => {
    const started = Date.now()
    const cloudName = CLOUDINARY_CLOUD_NAME.value()
    const dryRun = MEDIA_PURGE_DRY_RUN.value() || !cloudName
    if (!cloudName) {
      console.warn('[media] CLOUDINARY_CLOUD_NAME is not set; no sizes looked up, nothing deleted')
    } else {
      // Before the clean-up, so a file it deletes gives back its real size
      // rather than its estimate.
      // The sizes get up to four of the nine minutes, the clean-up the rest;
      // what is left over is read the next night.
      const sizes = await syncMediaSizes({
        db: getFirestore(),
        deadline: Date.now() + 4 * 60 * 1000,
        lookup: cloudinarySizer({
          fetch,
          cloudName,
          apiKey: CLOUDINARY_API_KEY.value(),
          secret: CLOUDINARY_API_SECRET.value(),
        }),
      })
      console.log(`[media] sizes ${JSON.stringify(sizes)}`)
    }
    const stats = await purgeMedia({
      db: getFirestore(),
      destroy: cloudinaryDestroyer({
        fetch,
        cloudName,
        apiKey: CLOUDINARY_API_KEY.value(),
        secret: CLOUDINARY_API_SECRET.value(),
      }),
      dryRun,
      // A minute of the nine left for the rest; what is not done is read
      // again the next night.
      deadline: started + 8 * 60 * 1000,
    })
    const { wouldDeleteIds, ...counts } = stats
    console.log(`[media] purge ${JSON.stringify(counts)}`)
    // Public ids name a family and a random file, nothing of what is in it.
    // In lines of a hundred, so no line comes near the log's size limit.
    for (let i = 0; i < (wouldDeleteIds?.length ?? 0); i += 100) {
      console.log('[media] would delete:', wouldDeleteIds.slice(i, i + 100).map(loggable).join(' '))
    }
  },
)

/**
 * Weekly inventory of the files from before the ledger — see
 * functions/mediaInventory.js. Counts the claimed ones into their families'
 * usage and reports the unclaimed ones in `mediaReports/<date>` and the log.
 * Deletes none of them. Runs every day: a run that does not get through the
 * account carries on the next day, and a new inventory starts a week after
 * the last one finished; on the other days it reads one document and stops.
 */
export const reportLegacyMedia = onSchedule(
  {
    schedule: '15 5 * * *',
    timeZone: ANNIVERSARY_TIMEZONE,
    timeoutSeconds: 540,
    secrets: [CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY],
  },
  async () => {
    const cloudName = CLOUDINARY_CLOUD_NAME.value()
    if (!cloudName) {
      console.warn('[media] CLOUDINARY_CLOUD_NAME is not set; no inventory')
      return
    }
    const started = Date.now()
    const cloudinary = { fetch, cloudName, apiKey: CLOUDINARY_API_KEY.value(), secret: CLOUDINARY_API_SECRET.value() }
    const result = await inventoryLegacyMedia({
      db: getFirestore(),
      list: cloudinaryLister(cloudinary),
      // Files stored as another kind than their signature was for; deleted
      // under the same switch as the daily clean-up.
      destroy: cloudinaryDestroyer(cloudinary),
      dryRun: MEDIA_PURGE_DRY_RUN.value(),
      // Two minutes of the nine left for a page in progress and the report.
      deadline: started + 7 * 60 * 1000,
    })
    if (result.skipped) return
    const { unclaimedSample, misfiledSample, ...counts } = result
    // A run that stopped short logs its counts so far; the report comes with
    // the run that finishes.
    console.log(`[media] legacy inventory ${JSON.stringify(counts)}`)
    if (!result.complete) return
    if (misfiledSample.length) {
      console.error('[media] files stored as another kind than signed, for example:', misfiledSample.map(loggable).join(' '))
    }
    if (unclaimedSample.length) console.log('[media] unclaimed, for example:', unclaimedSample.map(loggable).join(' '))
  },
)

// ---------------------------------------------------------------------------
// Deleting a family — see functions/familyDeletion.js
// ---------------------------------------------------------------------------

const deletionCall = (action, event, { fresh = false } = {}) =>
  onCall({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    try {
      // Before anything is read: asking for a deletion needs a recent password.
      if (fresh) requireRecentLogin(request.auth?.token)
      const result = await action({ db: getFirestore() }, request.auth?.uid, request.data)
      // Only a call that was allowed gets here: the family and the owner are
      // known to be real. No address, no ip.
      console.log(`[deletion] ${event} family=${loggable(request.data?.familyId)} by=${loggable(request.auth?.uid)}`)
      return result
    } catch (error) {
      if (error instanceof DeletionError || error instanceof MembershipError) throw new HttpsError(error.code, error.message)
      console.error('[deletion] call failed', error)
      throw new HttpsError('internal', 'Could not change the deletion')
    }
  })

/** Schedule the caller's family for deletion. Owner only. */
export const requestFamilyDeletion = deletionCall(requestDeletion, 'requested', { fresh: true })

/** Take a scheduled deletion back, until it has begun. Owner only. */
export const cancelFamilyDeletion = deletionCall(cancelDeletion, 'cancelled')

/**
 * Once a day: delete the families whose date has come, and carry on with the
 * ones an earlier run could not finish. One family failing does not stop the
 * others; it is tried again tomorrow. Each family gets a share of the run
 * (familyDeadline), so a large one finishes over several days instead of
 * keeping the others waiting.
 */
export const deleteScheduledFamilies = onSchedule(
  {
    schedule: '45 2 * * *',
    timeZone: ANNIVERSARY_TIMEZONE,
    timeoutSeconds: 540,
    secrets: [CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY],
  },
  async () => {
    const started = Date.now()
    const db = getFirestore()
    const cloudName = CLOUDINARY_CLOUD_NAME.value()
    const destroy = cloudName
      ? cloudinaryDestroyer({
          fetch,
          cloudName,
          apiKey: CLOUDINARY_API_KEY.value(),
          secret: CLOUDINARY_API_SECRET.value(),
        })
      : null

    // A minute short of the timeout, so the run ends between two steps rather
    // than in the middle of one.
    const runDeadline = started + 480 * 1000
    const families = await familiesToDelete(db, started)
    for (const [index, familyId] of families.entries()) {
      const deadline = familyDeadline(Date.now(), runDeadline, families.length - index)
      if (deadline === null) {
        // Not an error: these are tomorrow's first, and nothing of them began.
        console.log(`[deletion] out of time; ${families.length - index} families left for the next run`)
        break
      }
      try {
        const stats = await deleteFamily(
          { db, bucket: getStorage().bucket(), auth: getAuth(), destroy, deadline },
          familyId,
        )
        const line = `[deletion] family=${loggable(familyId)} ${JSON.stringify(stats)}`
        if (stats.outcome === 'incomplete') {
          console.error(`${line} did not finish; the next run carries on`)
          if (!destroy) console.error('[deletion] CLOUDINARY_CLOUD_NAME is not set, so no file can be deleted')
        } else {
          console.log(line)
        }
      } catch (error) {
        console.error(`[deletion] family=${loggable(familyId)} failed; the next run carries on`, error)
      }
    }
  },
)

// ---------------------------------------------------------------------------
// Access control — see docs/plan-a-zugriffskontrolle.md
//
// Everything below exists because a viewer used to have no identity Firestore
// could check: loginAsViewer compared the password in the browser and set a
// flag in localStorage, so `request.auth` stayed null. That forced the family
// document — encryption key included — to be world-readable.
//
// These functions issue an identity instead: a custom token carrying a
// `familyId` claim, which firestore.rules can verify.
// ---------------------------------------------------------------------------

// The fields the login page is allowed to see before anyone authenticates.
// This list is the entire public surface of a family, and it lives here — on
// the server — so a field added to `families` later cannot leak by default.
const PUBLIC_FAMILY_FIELDS = [
  'familySlug',
  'familyName',
  'loginHeaderImage',
  'loginPageMode',
  'loginTheme',
  'loginCustomHtml',
  'loginCustomCss',
  'loginCard',
]

// ── 1. Public mirror ────────────────────────────────────────────────────────

export const mirrorFamilyPublic = onDocumentWritten({ document: 'families/{familyId}', retry: true }, async (event) => {
  if (abandoned('mirror', event)) return
  // Only the id is taken from the event. Events can arrive late and out of
  // order, and a retry can replay one for up to an hour, so what is mirrored is
  // the family document as it is now (functions/slugs.js).
  await mirrorFamily(getFirestore(), event.params.familyId, PUBLIC_FAMILY_FIELDS)
})

// ── 2. Admin claims ─────────────────────────────────────────────────────────

/**
 * Keep the `familyId` / `role: 'admin'` claim in step with `adminUids`.
 *
 * A trigger rather than a call at each site: signup, invite redemption and
 * admin removal all end in a write to this one document, so this is the single
 * place where admin status is decided. A future flow that adds an admin gets
 * the claim without knowing this function exists.
 */
export const syncAdminClaims = onDocumentWritten({ document: 'families/{familyId}', retry: true }, async (event) => {
  if (abandoned('claims', event)) return
  await syncClaimsForFamily(
    { db: getFirestore(), auth: getAuth() },
    {
      familyId: event.params.familyId,
      before: event.data?.before?.exists ? event.data.before.data() : null,
      after: event.data?.after?.exists ? event.data.after.data() : null,
    },
  )
})

// ── 2b. Joining and leaving ─────────────────────────────────────────────────

const membershipCall = (action, { fresh = false } = {}) =>
  onCall({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    try {
      // The calls that cannot be undone need a password typed a moment ago.
      if (fresh) requireRecentLogin(request.auth?.token)
      return await action(request)
    } catch (error) {
      if (error instanceof MembershipError) throw new HttpsError(error.code, error.message)
      console.error('[membership] call failed', error)
      throw new HttpsError('internal', 'Could not change the admins')
    }
  })

/**
 * Join a family as an admin with an invite link — see functions/membership.js.
 * Who is asking, and whether their address is confirmed, is read from the
 * verified ID token, never from what the browser sent.
 */
export const redeemFamilyInvite = membershipCall(async (request) => {
  const result = await redeemInvite(
    { db: getFirestore() },
    {
      uid: request.auth?.uid,
      email: request.auth?.token?.email,
      emailVerified: request.auth?.token?.email_verified,
      role: request.auth?.token?.role,
    },
    request.data,
  )
  console.log(`[membership] invite redeemed family=${loggable(request.data?.familyId)} uid=${loggable(request.auth?.uid)}`)
  return result
})

/** Remove an admin from a family, with every pending invite. */
export const removeFamilyAdmin = membershipCall(async (request) => {
  const result = await removeAdmin({ db: getFirestore() }, request.auth?.uid, request.data)
  console.log(
    `[membership] admin removed family=${loggable(request.data?.familyId)} by=${loggable(request.auth?.uid)} target=${loggable(request.data?.uid)}`,
  )
  return result
}, { fresh: true })

/**
 * Delete the caller's own account, for an admin who owns no family. The
 * function wiring only supplies who is asking, from the verified token, and
 * the Auth call; the rules are in functions/membership.js. The log line has
 * the uid and not the address.
 */
export const deleteMyAccount = membershipCall(async (request) => {
  const result = await deleteAccount(
    { db: getFirestore(), deleteUser: (uid) => getAuth().deleteUser(uid) },
    { uid: request.auth?.uid, role: request.auth?.token?.role },
  )
  console.log(`[membership] account deleted uid=${loggable(request.auth?.uid)}`)
  return result
}, { fresh: true })

// ── 3. Viewer login ─────────────────────────────────────────────────────────

/**
 * Check a family's shared password and mint a viewer token. The checking and
 * the throttling live in viewerLogin.js; this is the wiring.
 *
 * Every failure answers the same way. "No such family" and "wrong password"
 * must not be distinguishable, or this endpoint becomes a way to enumerate
 * which families exist.
 *
 * The caller's address is not used: the functions framework trusts
 * X-Forwarded-For, so the caller chooses it. The limits that hold are the
 * family's (for devices that have never signed in) and the device's own.
 */
// Signing in is the first thing every viewer does, and a cold instance adds
// about half a second of loading, the Firestore channel and the token signing
// before bcrypt even starts. An instance kept warm removes that, at roughly
// 10 USD a month each, so none is by default: costs stay low, and setting this
// to 1 buys the faster sign-in without a change of code.
const VIEWER_LOGIN_MIN_INSTANCES = defineInt('VIEWER_LOGIN_MIN_INSTANCES', {
  default: 0,
  description: 'Instances of viewerLogin kept warm, so a viewer does not wait for a cold start',
})

export const viewerLogin = onCall({ enforceAppCheck: ENFORCE_APP_CHECK, minInstances: VIEWER_LOGIN_MIN_INSTANCES }, async (request) => {
  const result = await checkViewerLogin(
    {
      db: getFirestore(),
      compare: (password, hash) => bcrypt.compare(password, hash),
      // One viewer identity per family, because the password is per family
      // too. The payoff is revocation: changing the password revokes every
      // viewer in a single call. The cost is that a single device cannot be
      // locked out alone.
      //
      // `sv` is the family's viewer session version. The rules compare it with
      // the family document, so a token minted before a password change stops
      // working at once instead of living out its hour. It comes from
      // checkViewerLogin, which read it together with the hash it compared;
      // reading it here would be a second look, after a password change could
      // have happened.
      mintToken: (familyId, sv) =>
        getAuth().createCustomToken(`viewer:${familyId}`, { familyId, role: 'viewer', sv }),
      // The family id and what happened, never the password, a token or the ip.
      log: ({ familyId, outcome, device }) => {
        const line = `[viewerLogin] family=${loggable(familyId)} outcome=${outcome} device=${device}`
        if (outcome === 'ok') console.log(line)
        else console.warn(line)
      },
    },
    {
      familyId: request.data?.familyId,
      password: request.data?.password,
      deviceToken: request.data?.deviceToken,
    },
  )

  if (result.outcome === 'blocked') {
    throw new HttpsError('resource-exhausted', 'Too many attempts. Please wait a moment and try again.')
  }
  if (result.outcome !== 'ok') throw new HttpsError('permission-denied', 'Invalid password')
  return result.deviceToken ? { token: result.token, deviceToken: result.deviceToken } : { token: result.token }
})

// ── 4. Shared password ──────────────────────────────────────────────────────

/**
 * Set a family's shared password. Admin only, and the plaintext never lands in
 * Firestore — the hash is written to a subcollection no client can read.
 */
export const setSharedPassword = onCall({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first')

  const familyId = String(request.data?.familyId || '')
  const password = String(request.data?.password || '')
  if (!familyId) throw new HttpsError('invalid-argument', 'No family given')
  // It is what stands between a guesser and the family's encryption key, and
  // guessing is throttled, not stopped. Existing passwords keep working.
  if (password.length < MIN_SHARED_PASSWORD_LENGTH) {
    throw new HttpsError('invalid-argument', 'Password is too short')
  }

  const familySnap = await getFirestore().doc(`families/${familyId}`).get()
  // adminUids on the document, not the caller's claim: this is the source of
  // truth, and it is correct even before the claim trigger has caught up.
  if (!familySnap.exists || !adminUidsOf(familySnap.data()).includes(uid)) {
    throw new HttpsError('permission-denied', 'Not an admin of this family')
  }

  const db = getFirestore()
  const hash = await bcrypt.hash(password, 10)
  // Hash and version bump in one write: a login that checked the old password
  // must not be able to pick up the new version (see viewerLogin.js).
  // Everyone who logged in with the old password loses their session. That is
  // the point of changing it. Revoking refresh tokens stops renewals; the
  // version bump is what ends ID tokens already issued, which the rules compare
  // with the token's `sv` claim.
  // The admin check above came before the hash; replaceSharedPassword checks
  // again where it writes, so a removal in between wins.
  try {
    await replaceSharedPassword({ db, increment: (n) => FieldValue.increment(n), remove: () => FieldValue.delete() }, familyId, hash, uid)
  } catch (error) {
    if (error instanceof PasswordChangeError) throw new HttpsError(error.code, error.message)
    throw error
  }
  await getAuth().revokeRefreshTokens(`viewer:${familyId}`).catch(() => {})

  // Housekeeping, and none of it is what ends the old sessions: the device
  // tokens are bound to the old version and the push registrations only carry
  // metadata, so a failure here is logged and does not fail the change.
  const devices = await forgetViewerDevices(db, familyId).catch((error) => {
    console.error(`[password] family=${loggable(familyId)} could not forget the viewer devices`, error)
    return 'failed'
  })
  await deleteFcmTokens(db, familyId, `viewer:${familyId}`).catch((error) => {
    console.error(`[password] family=${loggable(familyId)} could not delete the viewer push tokens`, error)
  })
  console.log(`[password] shared password changed family=${loggable(familyId)} by=${loggable(uid)} devices=${devices}`)

  return { ok: true }
})
