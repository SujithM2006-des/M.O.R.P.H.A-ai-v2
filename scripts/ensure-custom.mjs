// Your own look lives in three files JARVIS rewrites when you ask him to
// restyle himself (src/custom/CustomLayout.tsx, custom-layout.css,
// user-theme.css). They are yours, so git leaves them alone (.gitignore);
// the project ships a default of each (*.default.*). Any that is missing — a
// fresh clone, a deleted file — is made from its default. Run by start.mjs and
// by `npm install` (postinstall); safe to run any time.
//
// One that was never restyled — still exactly a default MORPHA shipped
// (scripts/custom-defaults.json, made by hash-defaults.mjs) — is upgraded to
// the current default, keeping the old one as *.bak. Without this an install
// kept its first layout forever, and new features (the chat model menu) never
// appeared. A restyled file is never touched.

import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CUSTOM = join(HERE, '..', 'src', 'custom')
const FILES = [
  ['CustomLayout.default.tsx', 'CustomLayout.tsx'],
  ['custom-layout.default.css', 'custom-layout.css'],
  ['user-theme.default.css', 'user-theme.css'],
]

const fingerprint = (text) => createHash('sha256').update(String(text).replace(/\r/g, '')).digest('hex')

function shipped() {
  try {
    return JSON.parse(readFileSync(join(HERE, 'custom-defaults.json'), 'utf8'))
  } catch {
    return {}
  }
}

export function ensureCustom() {
  const made = []
  const known = shipped()
  for (const [from, to] of FILES) {
    const source = join(CUSTOM, from)
    const target = join(CUSTOM, to)
    if (!existsSync(source)) continue
    if (!existsSync(target)) {
      copyFileSync(source, target)
      made.push(to)
      continue
    }
    const mine = fingerprint(readFileSync(target, 'utf8'))
    if (mine === fingerprint(readFileSync(source, 'utf8'))) continue
    if ((known[from] ?? []).includes(mine)) {
      copyFileSync(target, `${target}.bak`)
      copyFileSync(source, target)
      made.push(`${to} (updated from an old default; the old one is ${to}.bak)`)
    }
  }
  return made
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const made = ensureCustom()
  console.log(made.length ? `made from defaults: ${made.join(', ')}` : 'custom look files present')
}
