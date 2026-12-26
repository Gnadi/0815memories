/**
 * Every string in the English locales is used somewhere.
 *
 * i18n.test.jsx holds the languages to the same keys, which also rewarded
 * keeping a string nothing shows: it was translated into two languages, four
 * for `common`, while strings the app did show were missing. This test reads
 * the source and fails on a key nothing refers to.
 *
 * A key counts as used when the source names it in quotes (or with its
 * namespace), reads an object above it whole (returnObjects), or matches a
 * template literal like `steps.${step}` or a prefix joined to a variable
 * ('steps.' + step).
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = globalThis.process.cwd()
// The legal pages are read whole, one object per page, by the page's slug.
const READ_WHOLE = ['legal']

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'locales' || name === '__tests__' || name === 'node_modules') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sources(path, out)
    else if (/\.(jsx?|mjs)$/.test(name)) out.push(readFileSync(path, 'utf8'))
  }
  return out
}

const flatten = (value, prefix = '') => Object.entries(value).flatMap(([key, child]) =>
  child && typeof child === 'object' && !Array.isArray(child) ? flatten(child, `${prefix}${key}.`) : [`${prefix}${key}`])

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

describe('locale keys', () => {
  it('are all used by the app', () => {
    const code = [...sources(join(ROOT, 'src')), ...sources(join(ROOT, 'scripts'))].join('\n')
    // `a.${x}.b` → /^a\..*\.b$/
    const templates = [...code.matchAll(/`([\w.:-]*\$\{[^`]*)`/g)]
      .map(([, literal]) => literal.replace(/^[\w-]+:/, ''))
      // A literal must start with a fixed key segment: `${a}.${b}` would match
      // every key there is.
      .filter((literal) => /^[\w-]+\./.test(literal))
      .map((literal) => new RegExp(`^${literal.split(/\$\{[^}]*\}/).map(escape).join('.*')}$`))

    // Every quoted string in the source, with and without a namespace.
    const quoted = new Set()
    for (const [, text] of code.matchAll(/['"`]([\w.:-]{1,200})['"`]/g)) {
      quoted.add(text)
      quoted.add(text.replace(/^[\w-]+:/, ''))
    }

    // Objects read whole: t('faq.items', { returnObjects: true }) uses every
    // string inside faq.items.
    const toPattern = (literal) => new RegExp(`^${literal.replace(/^[\w-]+:/, '').split(/\$\{[^}]*\}/).map(escape).join('.*')}$`)
    const whole = new Set([...code.matchAll(/t\(\s*['"]([\w.:-]+)['"]\s*,\s*\{\s*returnObjects/g)].map(([, key]) => key.replace(/^[\w-]+:/, '')))
    const wholeTemplates = [...code.matchAll(/t\(\s*`([^`]+)`\s*,\s*\{\s*returnObjects/g)].map(([, literal]) => toPattern(literal))

    const unused = []
    for (const file of readdirSync(join(ROOT, 'src', 'locales', 'en'))) {
      const ns = file.replace(/\.json$/, '')
      if (READ_WHOLE.includes(ns)) continue
      const keys = flatten(JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'en', file), 'utf8')))
      for (const key of keys) {
        const base = key.replace(/_(zero|one|two|few|many|other)$/, '')
        const parts = base.split('.')
        const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join('.'))
        const named = quoted.has(base) || ancestors.some((path) => whole.has(path) || wholeTemplates.some((pattern) => pattern.test(path)))
        const prefixed = parts.slice(0, -1).some((_, i) => quoted.has(`${parts.slice(0, i + 1).join('.')}.`))
        if (!named && !prefixed && !templates.some((pattern) => pattern.test(base))) unused.push(`${ns}:${key}`)
      }
    }
    expect(unused, 'nothing shows these strings: use or remove them, in every language').toEqual([])
  })
})
