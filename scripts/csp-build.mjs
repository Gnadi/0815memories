/**
 * Runs after the pages are built (npm run build): gives every HTML file in
 * dist/ its Content-Security-Policy, with the hashes of its own inline scripts
 * (scripts/cspMeta.mjs). Runs last, so no step changes a script after it has
 * been hashed.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withCspMeta } from './cspMeta.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return htmlFiles(path)
    return entry.name.endsWith('.html') ? [path] : []
  })
}

const files = htmlFiles(dist)
for (const file of files) writeFileSync(file, withCspMeta(readFileSync(file, 'utf8')))
console.log(`CSP: ${files.length} pages carry their policy`)
