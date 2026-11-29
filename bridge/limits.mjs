/**
 * How much of each AI's limit is used, for the Model Usage box.
 *
 *   OpenRouter  free-model requests today out of the daily allowance, and
 *               credit used, from its key endpoint.
 *   Gemini      Google publishes no usage for free keys: only whether it has
 *               hit its limit (resting) — said so plainly.
 *   Local       runs on this PC: no limit.
 */

import { readKeys } from './brain.mjs'

/** A percentage, 0–100, to one decimal below 10 (so 0.1% is not shown as 0). */
const pct = (v) => {
  if (v == null || !Number.isFinite(Number(v))) return null
  const n = Math.max(0, Math.min(100, Number(v)))
  return n < 10 ? Math.round(n * 10) / 10 : Math.round(n)
}

// ---------------------------------------------------------------- OpenRouter

const cache = {}
async function cached(id, ttlMs, fn) {
  const c = cache[id]
  if (c && Date.now() - c.at < ttlMs) return c.value
  try {
    const value = await fn()
    cache[id] = { at: Date.now(), value }
    return value
  } catch (err) {
    const value = c?.value ?? { note: `Could not read usage (${String(err.message).slice(0, 60)})`, meters: [] }
    // Don't retry a failing provider on every refresh: again in 30 s.
    cache[id] = { at: Date.now() - ttlMs + 30_000, value }
    return value
  }
}

async function openrouter(key) {
  const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const d = (await r.json()).data ?? {}
  const meters = []
  const free = d.free_model_daily_requests
  if (free?.limit) {
    meters.push({ label: 'Free requests today', pct: pct((free.used / free.limit) * 100), detail: `${free.used} of ${free.limit}`, resetsAt: nextUtcMidnight() })
  }
  if (d.limit) meters.push({ label: 'Credit', pct: pct(((d.usage ?? 0) / d.limit) * 100), detail: `$${(d.usage ?? 0).toFixed(2)} of $${d.limit}` })
  return { meters, note: d.is_free_tier ? 'Free tier' : null }
}

function nextUtcMidnight() {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString()
}

// ---------------------------------------------------------------- all

/**
 * Meters for every connected AI: { id: { meters: [{label, pct, detail,
 * resetsAt}], note } }.
 */
export async function providerLimits() {
  const keys = readKeys()
  const out = {}
  const jobs = []
  if (keys.openrouter?.key) jobs.push(cached('openrouter', 60_000, () => openrouter(keys.openrouter.key)).then((v) => (out.openrouter = v)))
  await Promise.all(jobs)
  if (keys.gemini?.key) out.gemini = { meters: [], note: 'Google shares no usage figures for free keys' }
  out.local = { meters: [], note: 'Runs on this PC: no limit' }
  // A reset time already passed says nothing true: drop it.
  const now = Date.now()
  for (const v of Object.values(out)) {
    for (const m of v?.meters ?? []) if (m.resetsAt && Date.parse(m.resetsAt) < now) m.resetsAt = null
  }
  return out
}
