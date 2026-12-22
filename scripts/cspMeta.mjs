/**
 * A Content-Security-Policy for each built page, as a <meta> tag that names
 * the hashes of that page's own inline scripts.
 *
 * vercel.json sends a CSP header, but it had no script-src or connect-src. The
 * login page of a family (`kaydo.app/family/<slug>`) renders HTML and SVG its
 * founder wrote, cleaned by DOMPurify, on the same origin as the Firebase
 * session and the family key. A single sanitizer bypass would have run
 * attacker script there, free to read the key and send it anywhere. With
 * script-src, script runs only from the app's own files and the inline scripts
 * of the built page; with connect-src, what runs can reach only the services
 * the app uses.
 *
 * The hashes cannot sit in vercel.json: vite-react-ssg writes an inline script
 * with the build's hash into every page, so they change with each build. A
 * <meta> policy is enforced alongside the header (a request must pass both),
 * and is computed here after the pages are written (scripts/csp-build.mjs).
 * The dev server is not covered: Vite's own client needs inline script.
 */
import { createHash } from 'node:crypto'

// Everything the app talks to with fetch, XHR or the Firebase SDKs.
// *.googleapis.com: Firestore, Auth (identitytoolkit, securetoken), Storage
// (firebasestorage), Messaging (fcmregistrations, firebaseinstallations).
// *.cloudfunctions.net: the callables in europe-west3. Cloudinary: signed
// uploads (api) and the encrypted media, fetched and decrypted in the page
// (res). Vercel Analytics and Speed Insights report to the site itself.
// blob: and data: are read back by the page itself and reach no one.
export const CONNECT_SOURCES = [
  "'self'",
  'https://*.googleapis.com',
  'https://*.cloudfunctions.net',
  'https://api.cloudinary.com',
  'https://res.cloudinary.com',
  'blob:',
  'data:',
]

// A browser ends a script at `</script` followed by a space, a slash or `>`,
// so `</script >` closes it too; hashing past that would name a script that
// never runs and leave the real one blocked.
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi
// Script types a browser runs. Anything else (JSON-LD, say) is data, and the
// policy does not apply to it.
const EXECUTABLE_TYPES = ['', 'text/javascript', 'application/javascript', 'module']

function typeOf(attributes) {
  const match = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)
  return match ? match[1].toLowerCase() : ''
}

/** The 'sha256-…' source of every inline script in `html` a browser would run. */
export function inlineScriptHashes(html) {
  const hashes = []
  for (const [, attributes, body] of html.matchAll(SCRIPT)) {
    if (/\bsrc\s*=/i.test(attributes)) continue
    if (!EXECUTABLE_TYPES.includes(typeOf(attributes))) continue
    const hash = `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`
    if (!hashes.includes(hash)) hashes.push(hash)
  }
  return hashes
}

/** The policy for a page whose inline scripts have these hashes. */
export function policyFor(hashes) {
  return [
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    `connect-src ${CONNECT_SOURCES.join(' ')}`,
    // The decryption workers are the app's own files; nothing from blob: runs.
    "worker-src 'self'",
  ].join('; ')
}

const META = /<meta http-equiv="Content-Security-Policy"[^>]*>/i

/**
 * `html` with its policy as the first element of <head>: a policy applies only
 * to what comes after it, and the inline scripts are in the head. A page that
 * already has one gets it replaced, so running the build step twice is safe.
 */
export function withCspMeta(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policyFor(inlineScriptHashes(html))}">`
  if (META.test(html)) return html.replace(META, meta)
  if (!/<head\b[^>]*>/i.test(html)) throw new Error('No <head> to put the Content-Security-Policy in')
  return html.replace(/<head\b[^>]*>/i, (head) => `${head}${meta}`)
}
