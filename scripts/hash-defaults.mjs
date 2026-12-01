// Fingerprints of every default look file MORPHA has ever shipped
// (src/custom/*.default.*, from git history), into scripts/custom-defaults.json.
// ensure-custom.mjs uses them: a personal look file still identical to one of
// them was never restyled, so it is upgraded to the current default instead of
// staying an old copy forever. Run before a release (installer/build.ps1 does):
//
//   node scripts/hash-defaults.mjs

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['CustomLayout.default.tsx', 'custom-layout.default.css', 'user-theme.default.css']
const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1e8 }).toString()
/** Line endings do not count: git may check a file out either way. */
const fingerprint = (text) => createHash('sha256').update(String(text).replace(/\r/g, '')).digest('hex')

const out = {}
for (const f of FILES) {
  const path = `src/custom/${f}`
  const seen = new Set()
  for (const commit of git('log', '--format=%H', '--', path).trim().split('\n').filter(Boolean)) {
    try {
      seen.add(fingerprint(git('show', `${commit}:${path}`)))
    } catch {
      /* the file was deleted in that commit */
    }
  }
  out[f] = [...seen].sort()
}
writeFileSync(join(ROOT, 'scripts', 'custom-defaults.json'), `${JSON.stringify(out, null, 1)}\n`)
console.log(Object.entries(out).map(([k, v]) => `${k}: ${v.length}`).join(', '))
