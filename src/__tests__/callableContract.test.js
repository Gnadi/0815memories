// @vitest-environment node
/**
 * The names of the callable functions, as the browser calls them and as
 * functions/index.js exports them, and the password checks that guard what
 * cannot be undone.
 *
 * Both sides were only tested against mocks of each other: the pages mock
 * httpsCallable, and the functions' tests call the modules behind index.js
 * directly. index.js itself, which names the functions and passes
 * `{ fresh: true }` to the calls that need a recent password, loads in no
 * unit test (it needs firebase-functions), so a renamed export or a dropped
 * flag kept every test green: the first broke the call in production with
 * not-found, the second let a stolen session delete a family. It is read here
 * as text instead.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..')
const index = readFileSync(join(root, 'functions', 'index.js'), 'utf8')

function sources(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') files.push(...sources(path))
    } else if (/\.jsx?$/.test(entry.name)) {
      files.push(path)
    }
  }
  return files
}

// Every name the browser calls, by callFunction (src/services/callable.js)
// or httpsCallable directly.
const called = new Map()
for (const file of sources(join(root, 'src'))) {
  const text = readFileSync(file, 'utf8')
  for (const [, name] of text.matchAll(/(?:callFunction\(|httpsCallable\(\s*functions\s*,\s*)'([A-Za-z]+)'/g)) {
    called.set(name, file.slice(root.length + 1))
  }
}

/**
 * One export statement of index.js: from `export const` to the first line
 * that, unindented, closes it with a parenthesis, as every call there ends.
 */
function exported(name) {
  const lines = index.split('\n')
  const first = lines.findIndex((line) => line.startsWith(`export const ${name} =`))
  if (first === -1) return null
  const last = lines.findIndex((line, i) => i >= first && /^\S.*\)$/.test(line))
  return lines.slice(first, last + 1).join('\n')
}

/** Owner and admin actions that cannot be undone: each needs a recent password. */
const IRREVERSIBLE = ['requestFamilyDeletion', 'removeFamilyAdmin', 'deleteMyAccount']

describe('the callable functions', () => {
  it('finds the calls the browser makes', () => {
    // A floor, so a change to how the browser calls them cannot empty the list.
    expect(called.size).toBeGreaterThanOrEqual(10)
    for (const name of [...IRREVERSIBLE, 'redeemFamilyInvite', 'viewerLogin', 'signUpload']) {
      expect(called.has(name), name).toBe(true)
    }
  })

  it('exports every one the browser calls, as a callable', () => {
    for (const [name, file] of called) {
      const text = exported(name)
      expect(text, `${name}, called in ${file}`).toBeTruthy()
      expect(text, name).toMatch(new RegExp(`export const ${name} = (?:onCall|membershipCall|deletionCall)\\(`))
    }
  })

  it('asks for a recent password before what cannot be undone', () => {
    for (const name of IRREVERSIBLE) {
      expect(exported(name), name).toMatch(/\{ fresh: true \}\)\s*$/)
    }
  })

  it('checks the password in the wrappers that take the flag', () => {
    for (const wrapper of ['deletionCall', 'membershipCall']) {
      const start = index.indexOf(`const ${wrapper} = (action`)
      expect(start, wrapper).toBeGreaterThan(-1)
      const body = index.slice(start, index.indexOf('\nexport ', start))
      expect(body, wrapper).toMatch(/\{ fresh = false \} = \{\}/)
      expect(body, wrapper).toContain('if (fresh) requireRecentLogin(request.auth?.token)')
    }
  })
})
