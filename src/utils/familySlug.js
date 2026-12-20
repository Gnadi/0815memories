/**
 * Generate a URL-safe slug from a family name.
 * "The Millers" → "the-millers"
 */
export function generateSlug(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

// Addresses that look like the service's own and are not for a family to
// claim. The same list is in functions/slugs.js, which is what enforces it; a
// test keeps the two equal. Here it only lets the signup form say so early.
export const RESERVED_SLUGS = ['www', 'api', 'app', 'admin', 'login', 'auth', 'support', 'help', 'mail', 'status', 'billing', 'account', 'security', 'kaydo', 'demo', 'static', 'assets', 'cdn']

export const RESERVED_SLUG_PREFIX = 'kaydo-'

export const isReservedSlug = (slug) => RESERVED_SLUGS.includes(slug) || slug.startsWith(RESERVED_SLUG_PREFIX)

/**
 * Extract a family slug from the current hostname's subdomain.
 * Returns null on localhost, IPs, bare domains, or vercel.app preview URLs.
 * E.g. "the-millers.familyheart.com" → "the-millers"
 */
export function getSubdomainSlug() {
  // No subdomain context during server-side pre-rendering (vite-react-ssg).
  if (typeof window === 'undefined') return null

  const hostname = window.location.hostname

  // Skip localhost and IP addresses
  if (hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return null
  }

  const parts = hostname.split('.')

  // Need at least 3 parts: slug.domain.tld
  // Skip *.vercel.app since wildcard subdomains aren't supported there
  if (parts.length < 3) return null
  if (parts.slice(-2).join('.') === 'vercel.app') return null

  // The subdomain is everything before the last two parts (domain.tld)
  const subdomain = parts.slice(0, -2).join('.')

  // Skip www or empty subdomains
  if (!subdomain || subdomain === 'www') return null

  return subdomain
}

/**
 * The current page at another family address on the same domain:
 * `the-millers.kaydo.app/x?y` → `the-miller-clan.kaydo.app/x?y`. For an
 * address a family moved away from (src/services/family.js).
 */
export function subdomainUrl(slug, location = window.location) {
  const domain = location.hostname.split('.').slice(-2).join('.')
  const port = location.port ? `:${location.port}` : ''
  return `${location.protocol}//${slug}.${domain}${port}${location.pathname}${location.search}${location.hash}`
}
