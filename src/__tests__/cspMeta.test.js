// @vitest-environment node
/* The Content-Security-Policy each built page carries (scripts/cspMeta.mjs).

   The header in vercel.json had no script-src or connect-src, while a family's
   login page renders HTML its founder wrote on the origin that holds the
   family key. The policy lets script run only from the app's files and the
   page's own inline scripts, and lets it reach only the app's services. A hash
   that does not match its script would stop the app from starting, so the
   hashing is checked against the browser's rule: SHA-256 of the script's text,
   exactly as it stands between the tags. */
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { CONNECT_SOURCES, inlineScriptHashes, policyFor, withCspMeta } from '../../scripts/cspMeta.mjs'

const sha = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`
const PAGE = [
  '<!DOCTYPE html><html lang="en"><head>',
  '<script>\n  var a = "ä"\n</script>',
  '<script type="module" crossorigin src="/assets/app-1.js"></script>',
  '<script type="application/ld+json">{"@type":"Organization"}</script>',
  "<script>window.__VITE_REACT_SSG_HASH__ = 'abc'</script>",
  '</head><body><div id="root"></div></body></html>',
].join('')

describe('the policy of a built page', () => {
  it('hashes the inline scripts a browser runs, as their text stands', () => {
    expect(inlineScriptHashes(PAGE)).toEqual([sha('\n  var a = "ä"\n'), sha("window.__VITE_REACT_SSG_HASH__ = 'abc'")])
  })

  it('ends a script where a browser does, also at an end tag with a space', () => {
    const page = '<head><script>var a = 1</script ><p>text</p><script>var b = 2</script\n></head>'
    expect(inlineScriptHashes(page)).toEqual([sha('var a = 1'), sha('var b = 2')])
  })

  it('leaves out scripts loaded from a file, and data such as JSON-LD', () => {
    const hashes = inlineScriptHashes(PAGE)
    expect(hashes).not.toContain(sha(''))
    expect(hashes).not.toContain(sha('{"@type":"Organization"}'))
  })

  it('puts the policy first in the head, before any script it governs', () => {
    const html = withCspMeta(PAGE)
    const meta = html.indexOf('<meta http-equiv="Content-Security-Policy"')
    expect(meta).toBe(html.indexOf('<head>') + '<head>'.length)
    expect(meta).toBeLessThan(html.indexOf('<script'))
  })

  it('replaces its policy when run again, rather than adding a second', () => {
    const once = withCspMeta(PAGE)
    expect(withCspMeta(once)).toBe(once)
    expect(once.match(/Content-Security-Policy/g)).toHaveLength(1)
  })

  it('allows script from the site and the hashed inline scripts only', () => {
    const policy = policyFor(["'sha256-x'"])
    expect(policy).toContain("script-src 'self' 'sha256-x'")
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|strict-dynamic|\*\s|https:\s/)
    expect(policy).toContain("worker-src 'self'")
  })

  it('lets the page reach the services the app uses', () => {
    // The upload address the app builds (src/utils/uploadSignature.js).
    const source = readFileSync(new URL('../utils/uploadSignature.js', import.meta.url), 'utf8')
    expect(source).toContain('https://api.cloudinary.com/')
    for (const host of ['https://api.cloudinary.com', 'https://res.cloudinary.com', 'https://*.googleapis.com', 'https://*.cloudfunctions.net']) {
      expect(CONNECT_SOURCES).toContain(host)
    }
    // …and nothing as wide as any https host.
    expect(CONNECT_SOURCES).not.toContain('https:')
    expect(CONNECT_SOURCES).not.toContain('*')
  })

  it('refuses a page it cannot protect', () => {
    expect(() => withCspMeta('<html><body><script>x()</script></body></html>')).toThrow(/head/)
  })

  it('runs after every other step of the build', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(scripts.build.trim().endsWith('node scripts/csp-build.mjs')).toBe(true)
  })
})
