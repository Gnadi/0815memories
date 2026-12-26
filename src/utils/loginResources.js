import { CLOUDINARY_CLOUD_NAME } from '../config/cloudinary'

// What a family's own login page may load and link to: the HTML and CSS its
// founder writes (utils/loginPageSanitizer.js) and the theme's background
// image (utils/loginTheme.js).
//
// Anything with an account can found a family, and its login page is served
// on kaydo.app. Links to anywhere made it a ready phishing page ("your session
// ran out — sign in here"), and every image, font or background from another
// host sent the IP address and browser of each visitor there — grandparents
// opening their family's page included — without a word to them. So a page
// loads only from itself, from data: URLs and from the app's own Cloudinary
// cloud, where the login designer puts uploaded pictures, and links only
// within the site.

// Relative addresses are resolved against a host that cannot exist (.invalid
// never resolves), so whatever lands there is the page's own origin in the
// browser, or nowhere.
const BASE = 'https://login-page.invalid/'
const BASE_ORIGIN = new URL(BASE).origin

// What the browser does to an address before reading it: tabs and line breaks
// are dropped anywhere in it, and spaces and control characters at its ends.
const isC0OrSpace = (char) => char.charCodeAt(0) <= 0x20
function normalize(value) {
  const chars = [...value.replace(/[\t\n\r]/g, '')]
  while (chars.length && isC0OrSpace(chars[0])) chars.shift()
  while (chars.length && isC0OrSpace(chars[chars.length - 1])) chars.pop()
  return chars.join('')
}

function parse(value) {
  try {
    // An address with a scheme parses on its own; one without is relative.
    return { url: new URL(value), absolute: true }
  } catch {
    try {
      return { url: new URL(value, BASE), absolute: false }
    } catch {
      return null
    }
  }
}

const isOwnCloud = (url) =>
  Boolean(CLOUDINARY_CLOUD_NAME) &&
  url.origin === 'https://res.cloudinary.com' &&
  url.pathname.startsWith(`/${CLOUDINARY_CLOUD_NAME}/`)

/** Whether the login page may load `value` (an image, video, font, …). */
export function isAllowedResource(value) {
  if (typeof value !== 'string') return false
  const address = normalize(value)
  if (address === '' || address.startsWith('#')) return true
  const parsed = parse(address)
  if (!parsed) return false
  if (parsed.url.protocol === 'data:') return true
  if (!parsed.absolute) return parsed.url.origin === BASE_ORIGIN
  return isOwnCloud(parsed.url)
}

/** Whether the login page may link to `value`: a place on the site itself. */
export function isAllowedLink(value) {
  if (typeof value !== 'string') return false
  const address = normalize(value)
  if (address === '' || address.startsWith('#')) return true
  const parsed = parse(address)
  return Boolean(parsed) && !parsed.absolute && parsed.url.origin === BASE_ORIGIN
}
