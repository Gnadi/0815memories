import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import i18n, { APP_LANGUAGES, NAMESPACES, EAGER_NAMESPACES, PAGE_NAMESPACES, SUPPORTED_LANGUAGES, isRtl, shownLanguage } from '../i18n'
import LanguageSwitcher from '../components/LanguageSwitcher'

// Read the locale files straight from disk rather than through the i18n module:
// only the eager namespaces are bundled there, the rest is code-split behind
// ensureAppTranslations(). Completeness has to be checked over all of them.
const localeModules = import.meta.glob('../locales/*/*.json', { eager: true })
const resources = {}
for (const [path, mod] of Object.entries(localeModules)) {
  const [, lng, file] = path.match(/\/locales\/([^/]+)\/([^/]+)\.json$/)
  resources[lng] ??= {}
  resources[lng][file] = mod.default
}

// Recursively collect leaf key paths from a nested translation object.
// Arrays are treated as leaves (their position/shape is what matters).
function leafKeys(obj, prefix = '') {
  let out = []
  for (const k of Object.keys(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    const v = obj[k]
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out = out.concat(leafKeys(v, path))
    } else {
      out.push(path)
    }
  }
  return out
}

// Languages that translate the public shell only. Every namespace of the
// signed-in app and the feature pages is therefore allowed to be absent, but
// the shell's own must all exist.
const SHELL_ONLY = NAMESPACES.filter((ns) => !EAGER_NAMESPACES.includes(ns))
const PARTIAL_LANGUAGES = { ar: SHELL_ONLY, fr: SHELL_ONLY }

describe('i18n translation completeness', () => {
  it('every namespace has matching key sets across all languages', () => {
    for (const ns of NAMESPACES) {
      const reference = new Set(leafKeys(resources.en[ns]))
      for (const lng of SUPPORTED_LANGUAGES) {
        if (lng === 'en') continue
        // Arabic and French cover the public shell only; the rest falls back to English.
        if (!resources[lng][ns]) {
          expect(PARTIAL_LANGUAGES[lng], `${lng}/${ns} is missing`).toContain(ns)
          continue
        }
        const keys = new Set(leafKeys(resources[lng][ns]))
        const missing = [...reference].filter((k) => !keys.has(k))
        const extra = [...keys].filter((k) => !reference.has(k))
        expect(missing, `${lng}/${ns} missing keys vs en`).toEqual([])
        expect(extra, `${lng}/${ns} extra keys not in en`).toEqual([])
      }
    }
  })

  it('German is available for the expected namespaces', () => {
    expect(SUPPORTED_LANGUAGES).toContain('de')
    expect(resources.de.common.language.de).toBe('Deutsch')
  })

  it('every namespace on disk is registered as eager, lazy or a page\'s own', () => {
    const onDisk = Object.keys(resources.en).sort()
    expect([...NAMESPACES].sort()).toEqual(onDisk)
    // A namespace in two lists would be shipped twice; in none, never at all.
    expect(new Set(NAMESPACES).size).toBe(NAMESPACES.length)
    expect(PAGE_NAMESPACES).toEqual(['features'])
  })

  it('keeps the public shell namespaces in the startup bundle', () => {
    // The pre-rendered landing page and the login form must have real strings
    // on their first synchronous render — they cannot wait for a chunk.
    expect(EAGER_NAMESPACES).toEqual(['common', 'landing', 'auth'])
    expect(i18n.getResourceBundle('en', 'landing')).toBeTruthy()
    expect(i18n.getResourceBundle('en', 'auth')).toBeTruthy()
  })
})

describe('language detection', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
    localStorage.clear()
  })

  it('opens /de in German, over a language chosen before', () => {
    localStorage.setItem('kaydo_lang', 'en')
    window.history.replaceState(null, '', '/de')
    expect(i18n.services.languageDetector.detect()[0]).toBe('de')
  })

  it('opens /fr in French', () => {
    window.history.replaceState(null, '', '/fr')
    expect(i18n.services.languageDetector.detect()[0]).toBe('fr')
    expect(isRtl('fr')).toBe(false)
  })

  it('opens /ar in Arabic, right to left', () => {
    window.history.replaceState(null, '', '/ar')
    expect(i18n.services.languageDetector.detect()[0]).toBe('ar')
    expect(isRtl('ar')).toBe(true)
    expect(isRtl('ar-MA')).toBe(true)
    expect(isRtl('de')).toBe(false)
  })

  it('leaves the language of every other address to the visitor', () => {
    for (const path of ['/', '/demo', '/login']) {
      window.history.replaceState(null, '', path)
      expect(i18n.services.languageDetector.detect()).not.toContain('de')
    }
  })
})

describe('the language a page is shown in', () => {
  it('is the chosen one wherever the app is translated into it', () => {
    expect(shownLanguage('de', '/home')).toBe('de')
    expect(shownLanguage('en-GB', '/settings')).toBe('en')
  })

  it('is English inside the app for a language only the public shell has', () => {
    // <html lang="ar" dir="rtl"> over English text: read in an Arabic voice and mirrored.
    expect(shownLanguage('ar', '/home')).toBe('en')
    expect(shownLanguage('fr', '/memory/abc')).toBe('en')
    expect(shownLanguage('ar', '/privacy-policy')).toBe('en')
    expect(isRtl(shownLanguage('ar', '/home'))).toBe(false)
  })

  it('stays Arabic or French on the pages translated into them', () => {
    for (const path of ['/', '/ar', '/fr/', '/login', '/signup', '/invite', '/family/smith', '/ar/sama-al-wilada']) {
      expect(shownLanguage('ar', path)).toBe('ar')
    }
    expect(shownLanguage('fr', '/fr/ciel-de-naissance')).toBe('fr')
  })

  it('names as app languages only those with every namespace', () => {
    for (const lng of APP_LANGUAGES) {
      for (const ns of NAMESPACES) expect(resources[lng]?.[ns], `${lng}/${ns}`).toBeTruthy()
    }
    // And the shell's namespaces exist in every language it is offered in.
    for (const lng of SUPPORTED_LANGUAGES) {
      for (const ns of ['common', 'auth', 'landing', 'sky']) expect(resources[lng]?.[ns], `${lng}/${ns}`).toBeTruthy()
    }
  })
})

describe('LanguageSwitcher', () => {
  afterEach(() => {
    i18n.changeLanguage('en')
    localStorage.clear()
  })

  it('switches the active language and persists the choice', () => {
    render(<LanguageSwitcher variant="sidebar" />)
    // The languages are the options of one dropdown, each in its own language.
    const select = screen.getByRole('combobox', { name: 'Language' })
    expect([...select.options].map((o) => o.text)).toEqual(['English', 'Deutsch', 'العربية', 'Français'])
    fireEvent.change(select, { target: { value: 'de' } })
    expect(i18n.language.split('-')[0]).toBe('de')
    expect(localStorage.getItem('kaydo_lang')).toBe('de')
  })
})
