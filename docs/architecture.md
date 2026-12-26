# Architecture

A map for finding your way around Kaydo before changing it. The README says
what Kaydo does; this page says where each part lives and how the parts
depend on each other. The detailed reasoning sits in the code comments, which
are written to be read. The other documents in `docs/` are design notes for
single features.

## The pieces

```
Browser (React SPA + service worker)
 │  encrypts family content with the family's AES key before it leaves
 │
 ├── Firebase Auth ─────── admins: email/password
 │                         viewers: custom token from viewerLogin
 ├── Firestore ─────────── all data; firestore.rules decide every read and write
 ├── Cloud Functions ───── viewer login, admin claims, public mirror, push,
 │   (functions/, europe-west3)  upload signatures and the media ledger
 └── Cloudinary ────────── media, stored as encrypted `raw` files
```

There is no server of our own. The browser talks to Firestore directly, so
**`firestore.rules` is the backend's authorization layer**. What the UI hides
is a convenience; what the rules deny is the actual protection.

## Who is asking

There are two roles, and both come from the Firebase ID token, never from
anything the client can edit:

- **Admins** sign in with email and password, and reset a forgotten one
  through Firebase's reset email (`sendAdminPasswordReset` in
  `AuthContext`); the answer never says whether an account exists. The
  password protects the account only: the family key does not depend on it,
  so a reset loses nothing. Because the reset goes to the account's address,
  an account becomes an admin only once that address is confirmed: founding a
  family (the rules, `hasVerifiedEmail()`) and redeeming an invite (the
  `redeemFamilyInvite` function) are refused without `email_verified` on the
  token. `/signup` and `/invite` lead through
  the confirmation, and `ProtectedRoute` sends an account no family lists
  back to `/signup` to finish. Admins from before that check keep their
  access and are asked on the home page to confirm. The `syncAdminClaims` trigger
  puts `{ familyId, role: 'admin' }` on their token whenever the family's
  `adminUids` change. The rules also accept an admin listed in `adminUids`
  whose claim has not arrived yet (`isAdminByDocument` in `firestore.rules`).
  Who the admins are changes in two places only, both transactions in
  `functions/membership.js`: `redeemFamilyInvite` adds the holder of an
  invite link, and `removeFamilyAdmin` takes an admin out together with every
  pending invite. The rules refuse a client any change to `adminUids`. The
  browser used to make these writes itself, and telling a real redemption
  from a replayed one was the part of the rules that kept needing repairs.
- **Viewers** have no account. They enter the family's shared password. The
  `viewerLogin` callable function checks it against a bcrypt hash in
  `families/{id}/secrets/auth`, with rate limiting, and returns a custom token
  with `role: 'viewer'`. Viewers can read and never write.

On the client, `src/context/AuthProviderImpl.jsx` works out the role and the
family, and `useFamilyKey` next to it the encryption key, from the family
document. `ProtectedRoute` in `src/App.jsx` guards routes:
`protect()` admits any member, `protectAdmin()` admins only.

Firebase is not in the startup bundle. `AuthProvider` in
`src/context/AuthContext.jsx` is a shell: on the pre-rendered pages (the
landing page, the legal pages) with nobody signed in, it hands out a
signed-out state and nothing else loads. On every other path, and wherever a
session is stored, it loads `AuthProviderImpl` and Firebase with it. The
landing page's claim form loads what it needs when it is used
(`context/signupAccount.js`). `startupFirebaseGuard.test.js` keeps the
startup files from importing Firebase again.

A family is addressed by its slug: `<slug>.kaydo.app` in production and
`/family/<slug>` anywhere (`src/utils/familySlug.js`). Before sign-in, the
login page can read two documents, each by its id and neither as a list:
`familySlugs/{slug}`, which names the family holding an address and keeps
slugs unique, and `familyPublic/{familyId}`, the family name and the
login-page design, mirrored there by `mirrorFamilyPublic` from a fixed
allowlist. Nobody without an account can list the families.

The slug is set from the family name at signup and changes only when an
admin changes the address in the settings; renaming the family leaves it.
An address a family moves away from stays its own for a year, marked
`retiredAt` in `familySlugs`, and the login page forwards it to the current
one; only then can another family claim it (`functions/slugs.js`).

## Encryption

Each family has one AES-256-GCM key, generated in the browser at signup and
stored as a JWK in the family document (`encryptionKeyJwk`). Only members can
read that document, and nobody can change the key in it: the rules refuse an
update that adds, replaces or removes it (`keepsEncryptionKey()`), since that
would make everything encrypted with the old key unreadable. `src/utils/encryption.js` encrypts text fields, JSON and
blobs; `src/utils/encryptedUpload.js` encrypts files and uploads them to
Cloudinary as `raw` resources. `src/components/media/` decrypts media for
display (`useDecryptedMedia`, `EncryptedImage`, …).

Because the key lives in Firestore, Kaydo is **not** zero-knowledge; the
README's *Security & encryption* section spells out that limit.

Every family has a key: the rules refuse to create a family without one
(`hasEncryptionKey()`), and Kaydo no longer opens a family from before
encryption. When the key does not come — the family document has none, the
browser cannot import it, or the document cannot be read — `useFamilyKey`
reports why (`keyError`) and `ProtectedRoute` shows that instead of the app.
The encryption helpers back this up: writing without a key throws, except in
the demo, whose family is the only one without one. The emulator seed is
encrypted like any other family, pictures included.

Reading is just as strict. Every stored value is ciphertext, so one that does
not decrypt is the wrong key or damaged data: `decryptText` and `decryptJSON`
throw (`encryption/decrypt-failed`) rather than hand the value back.
`decryptFields` and `decryptJSONFields` catch that per field: the field becomes
`null` and is named in the document's `unreadableFields`, so a list keeps its
other documents, and `UnreadableContentNotice` tells the user once that
something could not be read.

`firestore.rules` holds writes to the same line: every encrypted field must be
absent, `null`, or shaped like `encryptText` output (`isCiphertext`: base64, a
multiple of four, at least an IV and a tag long). A field a service forgets to
encrypt is refused instead of stored readable. The field lists there mirror
the services, and `src/__tests__/encryptedFieldsRules.test.js` checks each one;
a newly encrypted field goes into all three.

Moments were the exception until November 2026: their caption, location,
category and label were stored in clear. A moment written since carries
`textEncrypted: true`, and only a moment with that mark is decrypted. The older
ones are encrypted in an admin's browser the next time one opens the app
(`src/services/momentEncryption.js`, started by
`components/admin/MomentTextEncryption.jsx`), each in a transaction that reads
the moment again and checks that the ciphertext decrypts to the original before
writing it. The rules refuse a new moment in clear and take the mark from
nobody, but still let an unmarked moment be edited as it is, so that an app
loaded before the change keeps working. Once every family's moments carry the
mark, that last allowance can go.

Journal entries followed in December 2026, the same way: their title, mood and
volume were in clear, and are encrypted on an entry marked `textEncrypted`
(`src/services/journals.js`). So are the titles of videos and voice memos, in
memories, moments, journal entries and capsules, which held file names. Those
sit inside lists, which rules cannot read, so each item carries its own mark,
`titleEncrypted`, and `src/services/mediaTitles.js` is the one place that sets
it. The same admin component encrypts the entries and titles from before
(`src/services/legacyTextEncryption.js`); the media titles of memories and
moments are found only by reading them all, so a device does that once per
family. Capsules are left to their next write: a sealed one cannot be read.

## Data model

Every top-level collection holds documents for all families, each with a
`familyId` field. The rules check that field on every read and write, and
`familyUnchanged()` stops an update from moving a document to another
family.

| Collection | Holds | Written by |
| --- | --- | --- |
| `families/{id}` | name, slug, admins, key (set at signup, never changed), login-page design; `deletion`, the date the family is deleted on, written by the deletion functions only; `needsSharedPassword`, set at signup and removed by `setSharedPassword` with the first password, which the home page reads to ask for one | admins |
| `families/{id}/secrets/auth` | bcrypt hash of the shared password | `setSharedPassword` function only |
| `families/{id}/admins` | what the settings show about each admin | the membership functions only |
| `families/{id}/invites` | co-admin invite links; minted and revoked by admins, redeemed by `redeemFamilyInvite` | admins |
| `familyPublic/{id}` | the public login-page subset | `mirrorFamilyPublic` function only |
| `familySlugs/{slug}` | slug → family; `retiredAt` on an address the family moved away from, which forwards for a year | functions only |
| `founders/{uid}` | how many families an account has founded and not deleted (at most 3, checked by the rules on every new family); counted down by the family deletion, deleted with the account | the account itself, in the batch that creates a family |
| `memories`, `moments` | the feed | admins |
| `albums` | nothing: no code of the app reads or writes it. The rules still gate it, and the family deletion still deletes it, for whatever old documents a project may hold | nobody |
| `children`, `journals` | children (birth time and place for the birth sky, encrypted) and their journal entries and letters | admins |
| `blackbox`, `blackboxContent` | the Vault; time-locked capsules open by `request.time` | admins; viewers once a capsule has opened |
| `recipes` | recipe tree with versions and forks; viewers read a recipe and its forks once an admin shares it (`viewerVisible`, on every version); instructions in the rich editor or in Markdown (`instructionsFormat`) | admins |
| `scrapbooks`, `collages`, `highlights` | the creative tools | admins |
| `bestOf` | the monthly best-of, one per family and month (`docs/best-of.md`) | admins' devices, automatically |
| `ourYearRituals`, `ourYearChapters`, `ourYearEntries`, `ourYearLetters` | *Our Year*, readable by its two partners only | the partners |
| `fcmTokens` | devices registered for push; never readable by clients | family members |
| `notificationsQueue` | retired; closed in the rules | nobody |
| `rateLimits`, `viewerDevices` | viewer-login throttling and remembered devices | functions only |
| `familyDeletions` | one marker per family whose deletion has begun | functions only |
| `feedback` | app feedback, deliberately unencrypted, append-only; `expireAt` 12 months out (TTL) | family members |
| `printReservations` | leave to upload a print file, one per `printId`, counted per family for the quota | `reservePrintUpload` function only |
| `mediaAssets` | the media ledger: one entry per file on Cloudinary, with its family, state and the documents that use it (`docs/plan-media-lifecycle.md`) | functions only |
| `mediaUsage/{familyId}` | the bytes a family stores, for the storage quota | functions only |
| `mediaRates/{uid}`, `mediaRates/legacy~{familyId}` | an admin's uploads this hour, and a family's old files added to the ledger today | functions only |
| `mediaReports` | the weekly inventory of files from before the ledger, for the operator | functions only |

Composite indexes are in `firestore.indexes.json`. Both files are deployed
from CI on every push to `main` (`.github/workflows/firebase-firestore.yml`).

## Cloud Functions (`functions/`)

All functions are v2 and run in `europe-west3`, set in `setGlobalOptions` at
the top of `functions/index.js`. They run on Node 22, the runtime that
`engines` in `functions/package.json` names and their dependencies support.
The rest of the repository, CI, the tests and the build included, runs on
Node 24 (`.nvmrc`, and `engines` in the root `package.json`), which the
Firebase web SDK requires since version 13; the functions' code is tested
there too, so it must not use what Node 22 lacks.

| Function | Trigger | Does |
| --- | --- | --- |
| `viewerLogin` | callable | password check, rate limit, viewer token |
| `setSharedPassword` | callable, admins | stores a new password hash and revokes viewer sessions; the admin check is repeated in the transaction that writes, so a removal in between wins |
| `redeemFamilyInvite` | callable, a confirmed account holding an invite | makes the caller an admin and spends the invite |
| `removeFamilyAdmin` | callable, admins | removes an admin, their entry and every pending invite; raises the invite epoch |
| `deleteMyAccount` | callable, admins who own no family | leaves every family the caller is an admin of (as `removeFamilyAdmin` does), then deletes their Auth account; the owner deletes the family instead |
| `syncAdminClaims` | `families/{id}` written | admin role claims |
| `mirrorFamilyPublic` | `families/{id}` written | `familyPublic` mirror and slug registry, from the family document as it is read now (gone: both removed) |
| `notifyOnMemory`, `notifyOnMoment` | document created | push to the family |
| `dailyAnniversaryCheck` | schedule, 08:00 Europe/Berlin | anniversary push |
| `monthlyBestOfCheck` | schedule, the 1st, 18:00 Europe/Berlin | "best of last month" push |
| `createPrintCheckout` | callable, admins | creates the Peecho checkout for a print file, after checking its page count and size against the PDF |
| `purgePrintFiles` | schedule, 03:30 Europe/Berlin | deletes print files older than 30 days, the time the order dialog promises |
| `reservePrintUpload` | callable, admins | reserves a `printId` for one print-file upload, which `storage.rules` require; at most 5 per family in 30 days; refuses a family whose deletion is due or has begun |
| `signUpload` | callable, admins | signs Cloudinary uploads, up to 20 per call, records each in `mediaAssets`, applies the upload limits; refuses a family whose deletion is due or has begun |
| `trackMediaReferences` | any top-level document written | attaches files to the documents whose `mediaRefs` name them |
| `purgeUnusedMedia` | schedule, 04:15 Europe/Berlin | looks up the sizes of new files, then deletes files no document has used for 30 days, or abandoned for 7, in two steps a night apart: the first run only reserves a file (`deleting`), a later one destroys it (a dry run until switched on) |
| `reportLegacyMedia` | schedule, daily 05:15 Europe/Berlin | weekly inventory of files from before the ledger: counts claimed ones, reports the rest, deletes none of them. A run that does not get through the account keeps its place in `mediaReports/inventory` and the next day's carries on; a new inventory starts a week after the last finished. Does delete files stored as another kind than their upload was signed for (below) |
| `requestFamilyDeletion`, `cancelFamilyDeletion` | callable, the owner | set and clear the date a family is deleted on, 14 days out |
| `deleteScheduledFamilies` | schedule, 02:45 Europe/Berlin | deletes the families whose date has come: documents, files, print files, the viewer identity, the owner's account, the family document |

Deleting a family reaches into three systems and can stop halfway, so
`functions/familyDeletion.js` keeps no record of how far it got: every step
deletes whatever of the family is still there, and a run that stops is started
again the next day. A collection added to `firestore.rules` goes into
`FAMILY_COLLECTIONS` or `OTHER_COLLECTIONS` there, or
`familyDeletionCoverage.test.js` fails: a new collection has to say what
happens to it when its family is deleted.

A ledger entry leaves only when its file is gone under every resource type,
and a `pending` one only once it is older than a signature stays valid
(`SIGNATURE_VALID_MS`): `signUpload` refuses a family whose deletion is due, but
a signature issued just before still works for an hour. Until then the run
reports `incomplete` and the next day's run carries on. Entries in any state
are deleted the same way, including the ones the daily clean-up has reserved
(`deleting`), begun to destroy (`destroying`) or given up on (`lost`). Entries
of files from before the ledger (`legacy`) go. The files in a folder every
family shared stay: nothing proves which family such a file belongs to, so the
run only counts them (`legacyFilesKept`) and the deletion dialog says so. A
file in the family's own folder (`kaydo/f/<familyId>/…`) is provably the
family's and goes with it.

The trigger gives a file from before the ledger an entry only for the shapes
old uploads had (the shared folders `kaydo/encrypted`, `kaydo/videos`,
`kaydo/audio` and `kaydo`, and from 10 to 23 October 2026 a folder per family,
`kaydo/f/<familyId>/…`, each with Cloudinary's random id), and at most
`MEDIA_LEGACY_REFS_PER_DAY` new ones per family and day, counted in
`mediaRates/legacy~<familyId>`. A file in a family's folder gets an entry for
that family only, and once no document holds it, it is `detached` and the
daily clean-up deletes it like a file from the ledger's time; a file in a
shared folder becomes `unused`, which the clean-up never looks at.

Logic worth testing lives in its own module (`viewerLogin.js`, `slugs.js`,
`anniversary.js`, `bestOf.js`, `push.js`), and `src/__tests__/` imports it directly.
They are deployed from CI on merge once that is switched on, and by hand until
then (README, *Cloud Functions*).

The triggers that keep something in step with the documents —
`trackMediaReferences`, `syncAdminClaims`, `mirrorFamilyPublic` — retry a run
that failed, for up to an hour (`functions/retries.js`). They can because each
decides from the document as it is now, not from the event (`mirrorFamilyPublic`
takes only the family id from it and reads the document in the transaction that
writes), so a second run lands on the same answer; a trigger added to that list has to work the same
way. The push triggers do not retry: a second run would be a second
notification.

## The front end (`src/`)

| Path | What is there |
| --- | --- |
| `main.jsx`, `App.jsx` | entry point, routes, route guards, lazy loading |
| `pages/` | one component per route |
| `components/<feature>/` | components of one feature (`scrapbook/`, `ouryear/`, …) |
| `services/` | Firestore reads and writes per area, with their encryption (`memories.js`, …) — see below |
| `hooks/` | React state on top of the services: live lists, writers (`useMemories`, …) |
| `utils/` | encryption, uploads, rendering (canvas, PDF, video), slug handling |
| `context/` | the session: `AuthProviderImpl.jsx` (sign-in, role, family), `AuthContext.jsx` (the context, `useAuth`, and the shell that loads the former only where needed), `useFamilyKey.js` (the key, from the family document) |
| `config/` | the Firebase and Cloudinary clients; emulator switch; `firestore.js`, the one door to Firestore |
| `demo/` | the demo family: flag, in-memory database, content, banner |
| `constants/` | shared constants, some mirrored in `firestore.rules` |
| `locales/{en,de}/`, `i18n/` | translations; public namespaces load eagerly, the rest lazily |
| `sw.js` | the service worker (Workbox, `injectManifest`) |
| `__tests__/` | unit tests, rules tests (`*Rules.test.js`) |

The birth sky is also open to visitors without an account, at `/birth-sky`,
`/de/geburtshimmel`, `/fr/ciel-de-naissance` and `/ar/sama-al-wilada`
(pre-rendered, one language each, like the feature pages), linked from the
landing page. Its `sky` namespace is the one part of the app translated into
French and Arabic as well. The page reads and
writes no family's data: the sky is computed and drawn in the browser, and
the poster downloads for free. To order it as a wall print, the visitor signs
up; the poster's details wait in the browser's localStorage meanwhile
(`utils/sky/skyDraft.js`, at most 7 days) and `/birth-sky/continue` adds the
child, encrypted, to the new family. The order then goes the way a printed
scrapbook's does: a print file under `printFiles/`, the family's print quota,
a checkout from `createPrintCheckout` (with `product: 'poster'`, one page).

Every built page carries a Content-Security-Policy `<meta>` tag, added after
the build by `scripts/csp-build.mjs`: script only from the site and the
page's own inline scripts (by hash, computed per build), and connections
only to the hosts in `scripts/cspMeta.mjs`. It is enforced alongside the
header in `vercel.json`. A family's login page renders HTML its founder
wrote, on the origin that holds the family key; the policy is what keeps a
sanitizer bypass there from running script or sending anything away.

### Services

`src/services/` is where the app reads and writes Firestore, one module per
area: the collection, the queries, which fields are encrypted and how, and the
shape of what is written (`familyId`, timestamps). Hooks hold the React state
on top of it, and pages load single documents through it (`getRecipe`,
`getScrapbook`, …), so a list and a page decrypt a document the same way.
Lists subscribe through `subscribeDecrypted` (`services/decrypted.js`), which
delivers only the newest snapshot's documents: decrypting is asynchronous, and
an older snapshot must not overwrite a newer one.

Services reach Firestore through `config/firestore.js`, so the demo needs
nothing of its own here. ESLint refuses `config/firestore` imports outside
`src/services/` (`Timestamp` excepted), and the field helpers of
`utils/encryption.js` (`encryptFields`, `encryptJSON`, `decryptText`, …): which
fields of a document are encrypted is said in its service and nowhere else.
The NAS export decrypts through the services for the same reason
(`services/nasExport.js`). The one exception is the blur-up preview, which
`utils/encryptedUpload.js` encrypts as it makes it.

A service that writes media also writes `mediaRefs`, from the plaintext,
through `services/mediaRefs.js`: the server keeps a ledger of uploaded files
and cannot read rich text to see which are in use (`docs/plan-media-lifecycle.md`).
A collection that starts holding media is added to `MEDIA_COLLECTIONS` in
`functions/mediaRefs.js` as well.

An upload signature covers the file's public id but not its kind: Cloudinary
leaves `resource_type` out of what is signed. So the signature for one `raw`
file also lets a tampered browser store an `image` and a `video` under the
same id, and the ledger knows of one. Those extra files are deleted in two
places: with the file the ledger knows, when the clean-up or a family's
deletion removes it (`destroyUnderOtherTypes`), and by the weekly
`reportLegacyMedia` run, which lists the whole account and deletes a signed id
found under another kind than its ledger entry names. Until that run, such a
file does not count against the family's storage.

Build and delivery details that affect many changes:

- **Pre-rendering.** `vite-react-ssg` renders the landing page to static
  HTML at build time, at `/` in English, at `/de` in German, at `/fr` in French and at `/ar` in Arabic (right to left). For French and Arabic only the landing page and sign-in are translated; the rest of the app falls back to English
  (`LANDING_PATHS` in `src/i18n/`): crawlers detect no language, so each
  language needs an address of its own. Anything on the public routes must
  render in Node, without `window`. The signed-in app is client-only and
  lazy-loaded.
- **The shell is kept small.** Only the startup code and `index.html` are
  precached by the service worker (`scripts/shellPrecache.mjs`); pages and the
  signed-in translations load on demand. The HTML carries no module preloads,
  so the landing page paints first; a lazy page's own imports are preloaded
  together with it (`build.modulePreload` in `vite.config.js`). CI reports the
  shell's size on every PR.
- **Hosting** is Vercel (`vercel.json`): the SPA rewrite, cache headers,
  security headers. Everything server-side is a Cloud Function.

## The demo

`/demo` opens a demo family in the current tab, without an account and
without a server. It is the real app running on different data, so it is
built at the two seams everything already passes through:

- **The flag.** `src/demo/demoMode.js` keeps it in sessionStorage, so it
  belongs to one tab. Entering and leaving are hard navigations, because the
  flag is read once per page load. In a demo tab `config/firebase.js` does
  not start Firebase at all: no restored session, no listener, no push, and
  every callable reads as not configured. `utils/authStorage.js` neither reads
  nor writes the stored session, which belongs to whoever is signed in
  outside the demo.
- **Firestore.** Every Firestore call in `src/` goes through
  `src/config/firestore.js` (ESLint refuses direct `firebase/firestore`
  imports). Outside the demo it is the SDK; in a demo tab it answers from
  `src/demo/demoDatabase.js`, an in-memory implementation of the part of the
  Firestore API the app uses, including the read rules a visitor can see
  from the outside: the Vault's and Our Year's time locks.
- **The session.** `AuthProviderImpl` loads `src/demo/index.js`, which installs
  the database, filled by `src/demo/demoFamily.js` with the family in the
  interface language, and signs in its owner as an admin. The family has no
  encryption key, the only one allowed to, so the app writes its content as
  it is and shows the pictures in `public/demo-media/` as they are. Dates
  are counted from the moment the demo starts, so the family never ages.

Uploads in the demo become object URLs that live as long as the tab
(`utils/encryptedUpload.js`). What needs a server says so instead: the viewer
password, invite links, the print order, push and feedback. The demo is
lazy-loaded; only the flag and `config/firestore.js` are in the shell.

## Tests

| Kind | Where | Run with |
| --- | --- | --- |
| Unit and component | `src/__tests__/*.test.js(x)` | `npm test` |
| Security rules | `src/__tests__/*Rules.test.js`, listed in `package.json` | `npm run test:rules` |
| End to end | `e2e/*.e2e.js` | `npm run test:e2e` |

The rules and E2E tests run against the Firebase emulators. The E2E tests use
the demo family from `scripts/seed-emulator.mjs`, the same data
`npm run dev:local` starts with — except `e2e/demo.e2e.js`, which walks the
in-browser demo and needs no emulator.
