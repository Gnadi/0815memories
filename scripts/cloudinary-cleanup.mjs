#!/usr/bin/env node
/**
 * Clean up the whole Cloudinary account: list every file, say which are used,
 * and delete the ones nothing can use any more. The logic, and what each
 * verdict means, is in functions/mediaCleanup.js.
 *
 * Run by hand, never on a schedule. Without --delete it only writes a CSV.
 *
 * Usage:
 *   CLOUDINARY_CLOUD_NAME=… CLOUDINARY_API_KEY=… CLOUDINARY_API_SECRET=… \
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json \
 *     node scripts/cloudinary-cleanup.mjs                 # report only
 *     node scripts/cloudinary-cleanup.mjs --delete        # + old files under kaydo/ nothing uses
 *     node scripts/cloudinary-cleanup.mjs --delete --outside   # + files outside kaydo/
 *
 *   --out <file>   where the CSV goes (default: cloudinary-cleanup-<date>.csv)
 *   --project <id> the Firebase project, if the credentials do not say
 *
 * Against the emulators, set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 and
 * --project demo-kaydo instead of the credentials.
 *
 * The service-account key is a full-access credential. .gitignore covers
 * `service-account*.json` and `*-firebase-adminsdk-*.json`; delete it when done.
 * Do not use the app while --delete runs: a photo added in those minutes is
 * not seen by the second look the script takes before deleting.
 */
import { writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { initializeApp, applicationDefault } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import {
  LEDGER_COLLECTIONS,
  classifyAccount,
  cloudinaryAccountLister,
  cloudinaryTypedDestroyer,
  deletable,
  deleteFiles,
  summarize,
  toCsv,
} from '../functions/mediaCleanup.js'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const DELETE = flag('--delete')
const OUTSIDE = flag('--outside')
const OUT = option('--out') ?? `cloudinary-cleanup-${new Date().toISOString().slice(0, 10)}.csv`
const PROJECT = option('--project')

const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: secret } = process.env
if (!cloudName || !apiKey || !secret) {
  console.error('Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.')
  process.exit(1)
}
if (OUTSIDE && !DELETE) {
  console.error('--outside only means something with --delete.')
  process.exit(1)
}

initializeApp(
  process.env.FIRESTORE_EMULATOR_HOST
    ? { projectId: PROJECT ?? 'demo-kaydo' }
    : { credential: applicationDefault(), ...(PROJECT ? { projectId: PROJECT } : {}) },
)
const db = getFirestore()

// Every document of every collection and subcollection, except the ledger's.
async function* documentsUnder(collections) {
  for (const collection of collections) {
    if (LEDGER_COLLECTIONS.includes(collection.id) && !collection.parent) continue
    const snap = await collection.get()
    for (const doc of snap.docs) {
      yield doc.data()
      yield* documentsUnder(await doc.ref.listCollections())
    }
  }
}

const cloudinary = { fetch, cloudName, apiKey, secret }
const classify = () =>
  classifyAccount({
    db,
    list: cloudinaryAccountLister(cloudinary),
    documents: async function* () {
      yield* documentsUnder(await db.listCollections())
    },
  })

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
function report(run) {
  console.log(`${run.documentCount} documents searched, ${run.files.length} files on Cloudinary:`)
  for (const [verdict, { files, bytes }] of Object.entries(summarize(run.files))) {
    console.log(`  ${verdict.padEnd(8)} ${String(files).padStart(6)} files  ${mb(bytes)}`)
  }
  if (run.familiesNotIndexed.length) {
    console.log(`Families that have not indexed their media: ${run.familiesNotIndexed.join(', ')}`)
  }
}

async function main() {
  const first = await classify()
  report(first)
  // A key without the Admin API's read permission is answered with an empty
  // list, not an error.
  if (first.files.length === 0) {
    console.log('Cloudinary listed no files at all. Check that the API key may use the Admin API and belongs to the right product environment.')
  }
  await writeFile(OUT, toCsv(first.files))
  console.log(`Every file with its verdict: ${OUT}`)

  if (!DELETE) {
    console.log('Nothing deleted. Read the CSV, then run again with --delete (and --outside for files outside kaydo/).')
    return
  }

  // Refuses here already, before asking, if the documents cannot be trusted.
  const planned = deletable(first, first, { outside: OUTSIDE })
  if (planned.length === 0) {
    console.log('Nothing to delete.')
    return
  }
  console.log(`\nAbout to delete ${planned.length} files (${mb(planned.reduce((n, f) => n + f.bytes, 0))}) from Cloudinary account "${cloudName}". This cannot be undone.`)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(`Type the cloud name to go ahead: `)
  rl.close()
  if (answer.trim() !== cloudName) {
    console.log('Not confirmed; nothing deleted.')
    return
  }

  // A second look, so a file a document picked up while the question was open
  // is kept.
  const second = await classify()
  const files = deletable(first, second, { outside: OUTSIDE })
  const stats = await deleteFiles({ db, destroy: cloudinaryTypedDestroyer(cloudinary), files, log: console.error })
  console.log(`Deleted ${stats.deleted} files (${mb(stats.bytes)}); ${stats.failed} failed${stats.raced ? `; ${stats.raced} picked up again and kept as lost` : ''}.`)
  if (stats.failed) console.log('Run it again to retry the failed ones.')
}

// A refusal (a family that has not indexed its media, no documents) is a
// message for the person running this, not a stack trace.
try {
  await main()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
