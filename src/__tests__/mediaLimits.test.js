/**
 * The browser and the functions know Cloudinary's largest file by two
 * settings: VITE_CLOUDINARY_MAX_UPLOAD_BYTES (src/constants/media.js) and
 * MEDIA_MAX_FILE_MB (functions/index.js). They are the same limit, so their
 * defaults must agree; the README and both comments say to change them
 * together.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_UPLOAD_BYTES } from '../constants/media'

const functionsIndex = readFileSync(join(globalThis.process.cwd(), 'functions', 'index.js'), 'utf8')

describe('the largest file', () => {
  it('has the same default in the browser and in the functions', () => {
    const declared = /defineInt\('MEDIA_MAX_FILE_MB',\s*\{\s*default:\s*(\d+)/.exec(functionsIndex)
    expect(declared, 'MEDIA_MAX_FILE_MB is no longer declared in functions/index.js').toBeTruthy()
    expect(Number(declared[1]) * 1024 * 1024).toBe(MAX_UPLOAD_BYTES)
  })
})
