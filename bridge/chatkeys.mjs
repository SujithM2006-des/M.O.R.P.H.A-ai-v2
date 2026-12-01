/**
 * Chat with your own API key: Claude (Anthropic), ChatGPT (OpenAI) and Gemini
 * (Google), each answering with its flagship model — the premium way an app
 * may use them (a Claude Pro or ChatGPT Plus plan reaches only the providers'
 * own apps). The keys stay in ~/.jarvis/keys.json (encrypted, brain.mjs);
 * the window never sees them: it asks here, and the words stream back.
 * Without a key a chat model answers through Puter instead (src/lib/puter.ts).
 *
 * All three take the OpenAI chat format (Anthropic's and Google's
 * compatibility endpoints), so one client serves them.
 */
import { streamText } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { readKeys } from './brain.mjs'

/** Which saved key each chat family uses, where it is sent, and its models best first. */
export const CHAT_KEYED = {
  claude: {
    key: 'anthropic',
    label: 'Anthropic',
    base: 'https://api.anthropic.com/v1/',
    list: { url: 'https://api.anthropic.com/v1/models?limit=100', headers: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }) },
    prefer: ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-sonnet-5'],
  },
  chatgpt: {
    key: 'openai',
    label: 'OpenAI',
    base: 'https://api.openai.com/v1',
    list: { url: 'https://api.openai.com/v1/models', headers: (k) => ({ authorization: `Bearer ${k}` }) },
    prefer: ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.5', 'gpt-5.4', 'gpt-5'],
  },
  gemini: {
    key: 'gemini',
    label: 'Google',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    list: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/models', headers: (k) => ({ authorization: `Bearer ${k}` }) },
    prefer: ['gemini-4-carbon', 'gemini-4-argon', 'gemini-3.1-pro-preview', 'gemini-2.5-pro', 'gemini-3.5-flash', 'gemini-2.5-flash'],
  },
}

const keyFor = (family) => {
  const c = CHAT_KEYED[family]
  return c ? String(readKeys()[c.key]?.key ?? '') : ''
}
export const hasChatKey = (family) => Boolean(keyFor(family))

/**
 * The models a key may answer with, best first: the preferred ones its
 * account lists (checked once an hour). `skip` holds the ones that refused
 * lately — a free key has no quota for the flagship (Gemini answered "Too
 * Many Requests"), so the next best is used instead of failing.
 */
const listed = new Map()
const skip = new Map() // `${family}:${model}` -> until
async function candidates(family) {
  const c = CHAT_KEYED[family]
  const key = keyFor(family)
  if (!c || !key) return []
  let hit = listed.get(family)
  if (!hit || hit.key !== key || Date.now() - hit.at > 3_600_000) {
    let ids = []
    try {
      const r = await fetch(c.list.url, { headers: c.list.headers(key), signal: AbortSignal.timeout(10_000) })
      if (r.ok) ids = ((await r.json()).data ?? []).map((m) => String(m.id ?? '').replace(/^models\//, ''))
    } catch {
      /* listed next time; the preferred ones are tried */
    }
    const ordered = ids.length ? c.prefer.filter((m) => ids.includes(m)) : [...c.prefer]
    if (!ordered.length) ordered.push(ids.find((m) => /opus|pro\b|-pro|sol|ultra/i.test(m)) ?? c.prefer[0])
    hit = { key, at: Date.now(), ordered }
    listed.set(family, hit)
  }
  const now = Date.now()
  const open = hit.ordered.filter((m) => (skip.get(`${family}:${m}`) ?? 0) < now)
  return open.length ? open : hit.ordered.slice(-1)
}
/** The model a key answers with now (its best one that has not refused lately). */
export async function chatModelFor(family) {
  return (await candidates(family))[0] ?? null
}

/**
 * Answer a chat with the family's key, streaming the words to `onText`.
 * Resolves { text, model, usage }; throws a sentence for the user if it cannot.
 */
export async function chatWithKey(family, messages, onText, signal) {
  const c = CHAT_KEYED[family]
  const key = keyFor(family)
  if (!c || !key) throw new Error('no key')
  const provider = createOpenAICompatible({ name: c.key, baseURL: c.base, apiKey: key, includeUsage: true })
  const system = messages.find((m) => m.role === 'system')?.content
  const rest = messages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ role: m.role, content: String(m.content) }))
  let last = ''
  let lastModel = ''
  for (const model of await candidates(family)) {
    lastModel = model
    let text = ''
    let failed = null
    // No retries: a model the key may not use is passed over at once.
    const r = streamText({ model: provider(model), system, messages: rest, abortSignal: signal, maxRetries: 0, onError: ({ error }) => (failed = error) })
    for await (const delta of r.textStream) {
      text += delta
      onText(delta)
    }
    if (!failed || text) {
      const usage = await Promise.resolve(r.totalUsage).catch(() => null)
      return { text, model, usage }
    }
    last = String(failed?.message ?? failed)
    if (signal?.aborted) break
    if (/401|invalid.*key|authentication|permission/i.test(last)) throw new Error(`The ${c.label} API key was refused: check it in Customize, AI accounts.`)
    // Over this model's quota, or not open to this key: the next best, and
    // this one left alone for 30 minutes.
    if (/429|too many|rate|quota|resource.?exhausted|404|not found|does not exist|not supported/i.test(last)) {
      skip.set(`${family}:${model}`, Date.now() + 30 * 60_000)
      continue
    }
    break
  }
  if (/402|credit|billing|insufficient/i.test(last)) throw new Error(`The ${c.label} account has no credit left for the API: add some at the ${c.label} console.`)
  if (/429|too many|rate|quota|resource.?exhausted/i.test(last)) throw new Error(`${c.label}: this key's limit is reached for now on every model it may use. Try again later, or add credit to the key.`)
  throw new Error(`${c.label} (${lastModel}) failed: ${last.split('\n')[0].slice(0, 200)}`)
}
