import { describe, it, expect, afterEach, vi } from 'vitest'
import { generateSlug, getSubdomainSlug, RESERVED_SLUGS, RESERVED_SLUG_PREFIX, isReservedSlug, subdomainUrl } from '../utils/familySlug'
import {
  RESERVED_SLUGS as FUNCTIONS_RESERVED_SLUGS,
  RESERVED_SLUG_PREFIX as FUNCTIONS_RESERVED_SLUG_PREFIX,
  isReservedSlug as isFunctionsReservedSlug,
} from '../../functions/slugs.js'

// familySlug pulls `db` from ../config/firebase, which eagerly tries to call
// initializeApp. The pure helpers exercised here don't touch Firestore, but we
// still need to mock the module to stop import-time side effects.
vi.mock('../config/firebase', () => ({ db: null }))

describe('generateSlug', () => {
  it('lowercases and hyphenates spaces', () => {
    expect(generateSlug('The Millers')).toBe('the-millers')
  })

  it('strips non alphanumeric characters', () => {
    expect(generateSlug("O'Brien & Co.")).toBe('obrien-co')
  })

  it('collapses repeated spaces and hyphens', () => {
    expect(generateSlug('A   B --- C')).toBe('a-b-c')
  })

  it('trims leading and trailing hyphens', () => {
    expect(generateSlug('  --hello--  ')).toBe('hello')
  })

  it('returns empty string when nothing survives normalization', () => {
    expect(generateSlug('!!!')).toBe('')
  })

  it('preserves digits', () => {
    expect(generateSlug('Family 2024')).toBe('family-2024')
  })
})

describe('getSubdomainSlug', () => {
  const originalLocation = window.location

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: originalLocation, configurable: true })
  })

  function setHostname(hostname) {
    Object.defineProperty(window, 'location', {
      value: { ...originalLocation, hostname },
      configurable: true,
    })
  }

  it('returns null on localhost', () => {
    setHostname('localhost')
    expect(getSubdomainSlug()).toBe(null)
  })

  it('returns null on IP addresses', () => {
    setHostname('192.168.1.1')
    expect(getSubdomainSlug()).toBe(null)
  })

  it('returns null on bare domains (no subdomain)', () => {
    setHostname('familyheart.com')
    expect(getSubdomainSlug()).toBe(null)
  })

  it('returns null on vercel.app preview URLs', () => {
    setHostname('kaydo-abc123.vercel.app')
    expect(getSubdomainSlug()).toBe(null)
  })

  it('returns null when the subdomain is "www"', () => {
    setHostname('www.familyheart.com')
    expect(getSubdomainSlug()).toBe(null)
  })

  it('extracts the subdomain from a standard three-part hostname', () => {
    setHostname('the-millers.familyheart.com')
    expect(getSubdomainSlug()).toBe('the-millers')
  })

  it('keeps multi-segment subdomains intact', () => {
    setHostname('beta.the-millers.familyheart.com')
    expect(getSubdomainSlug()).toBe('beta.the-millers')
  })
})

describe('reserved slugs', () => {
  it('are the same list in the client and in the functions', () => {
    expect([...RESERVED_SLUGS].sort()).toEqual([...FUNCTIONS_RESERVED_SLUGS].sort())
    expect(RESERVED_SLUG_PREFIX).toBe(FUNCTIONS_RESERVED_SLUG_PREFIX)
  })

  it('include every address that starts like the service', () => {
    // `kaydo-help.kaydo.app`, styled like the app, made a convincing phishing page.
    for (const name of ['kaydo-help', 'kaydo-support', 'kaydo-login']) {
      expect(isReservedSlug(name)).toBe(true)
      expect(isFunctionsReservedSlug(name)).toBe(true)
    }
    expect(isReservedSlug('kaydos')).toBe(false)
    expect(isReservedSlug('the-kaydo-family')).toBe(false)
  })

  it('cover the names that pass for the service itself', () => {
    for (const name of ['www', 'api', 'admin', 'login', 'support', 'kaydo', 'cdn']) {
      expect(isReservedSlug(name)).toBe(true)
    }
    expect(isReservedSlug('the-millers')).toBe(false)
  })
})

describe('subdomainUrl', () => {
  it('puts the same page on another family address, port and all', () => {
    const at = (href) => new URL(href)
    expect(subdomainUrl('the-miller-clan', at('https://the-millers.kaydo.app/?admin=1#x'))).toBe('https://the-miller-clan.kaydo.app/?admin=1#x')
    expect(subdomainUrl('b', at('http://a.example.test:5173/login'))).toBe('http://b.example.test:5173/login')
  })
})
