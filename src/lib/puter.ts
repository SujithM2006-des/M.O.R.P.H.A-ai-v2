/**
 * Chat models through Puter (puter.com): Claude, ChatGPT, Gemini, Grok,
 * DeepSeek, Mistral, Llama, Qwen — and Blackbox if Puter lists it — with one
 * Puter sign-in and no API keys.
 *
 * Free or premium is Puter's "user pays" model: every Puter account has a free
 * monthly allowance, and a subscribed one (puter.auth.getUser().subscribed) has
 * paid credit. Free accounts get each family's small, fast model, so the free
 * allowance lasts; subscribed accounts get its flagship (PREFER). Detected, not
 * set: subscribing on Puter switches every family to premium on the next check.
 *
 * Only the chat view uses these models (typed requests answered on screen).
 * Automations stay on the local model, with their tools (bridge/engine-free.mjs).
 *
 * The SDK is loaded the first time it is needed (about 3 MB), not at start.
 */
import type { Turn } from '../store'
import { BRIDGE_HTTP_URL } from '../config'
import { bfetch } from './bridgeAuth'

type Puter = typeof import('@heyputer/puter.js').default

let sdk: Promise<Puter> | null = null
function load(): Promise<Puter> {
  sdk ??= import('@heyputer/puter.js').then((m) => (m.puter ?? m.default) as Puter).catch((err) => {
    sdk = null
    throw err
  })
  return sdk
}

/** The model families the chat offers, in menu order. */
export const FAMILIES = [
  { id: 'claude', label: 'Claude', match: /claude|anthropic/ },
  { id: 'chatgpt', label: 'ChatGPT', match: /\bgpt|openai|chatgpt|\bo[1-9]\b/ },
  { id: 'gemini', label: 'Gemini', match: /gemini/ },
  { id: 'grok', label: 'Grok', match: /grok|x-ai|xai/ },
  { id: 'deepseek', label: 'DeepSeek', match: /deepseek/ },
  { id: 'mistral', label: 'Mistral', match: /mistral|mixtral|codestral|magistral/ },
  { id: 'llama', label: 'Llama', match: /llama/ },
  { id: 'qwen', label: 'Qwen', match: /qwen/ },
  { id: 'blackbox', label: 'Blackbox', match: /blackbox/ },
] as const
export type FamilyId = (typeof FAMILIES)[number]['id']

/** Not chat models: pictures, speech, embeddings, moderation, OCR. */
const NOT_CHAT = /image|dall-?e|imagen|tts|speech|audio|realtime|transcri|whisper|embed|moderation|guard|search-preview|veo|sora|video|ocr|robotics|-mt-|character|voxtral/i

/**
 * Each family's model for a free account (small and fast, so the free
 * allowance lasts) and for a premium one (its flagship), best first. The first
 * that Puter lists is used. Puter gives no prices to a signed-out list, so the
 * order is set here; a family with none of these falls back to its own ids.
 */
const PREFER: Record<FamilyId, { free: string[]; premium: string[] }> = {
  claude: { free: ['claude-haiku-5-5', 'claude-haiku-4-5-20251001'], premium: ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5'] },
  chatgpt: { free: ['gpt-5.4-nano', 'gpt-5-nano', 'gpt-5.4-mini', 'gpt-4o-mini'], premium: ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.5-2026-04-23'] },
  gemini: { free: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'], premium: ['gemini-4-carbon', 'gemini-4-argon', 'gemini-3.1-pro-preview', 'gemini-2.5-pro'] },
  grok: { free: ['grok-4-1-fast-non-reasoning', 'grok-4-20-non-reasoning'], premium: ['grok-4.7', 'grok-4.6', 'grok-4.5'] },
  deepseek: { free: ['deepseek-flash', 'deepseek-v4.1-flash'], premium: ['deepseek-v4-pro'] },
  mistral: { free: ['mistral-small-2603'], premium: ['mistral-large-4', 'mistral-large-2512'] },
  llama: { free: [], premium: [] },
  qwen: { free: ['qwen3.7-flash', 'qwen-flash'], premium: ['qwen3.7-max', 'qwen-max'] },
  blackbox: { free: [], premium: [] },
}

/**
 * Each family's chat model ids from Puter's live list: Puter's own ids first
 * ("claude-sonnet-5-5"), then ones resold through another service
 * ("openrouter:…"), which are used only when a family has no own ones.
 */
let catalog: Promise<Record<string, string[]>> | null = null
export function models(): Promise<Record<string, string[]>> {
  catalog ??= (async () => {
    const puter = await load()
    const list = (await puter.ai.listModels()) as Record<string, unknown>[]
    const own: Record<string, string[]> = {}
    const resold: Record<string, string[]> = {}
    for (const m of list) {
      const id = String(m.id ?? '')
      const hay = `${id} ${String(m.provider ?? '')} ${String(m.name ?? '')}`.toLowerCase()
      if (!id || NOT_CHAT.test(hay)) continue
      // By the id first: Grok served through Azure OpenAI is still Grok.
      const fam = FAMILIES.find((f) => f.match.test(id.toLowerCase())) ?? FAMILIES.find((f) => f.match.test(hay))
      if (fam) ((id.includes(':') ? resold : own)[fam.id] ??= []).push(id)
    }
    const out: Record<string, string[]> = {}
    for (const f of FAMILIES) {
      const ids = own[f.id]?.length ? own[f.id] : resold[f.id]
      if (ids?.length) out[f.id] = ids
    }
    return out
  })().catch((err) => {
    catalog = null
    throw err
  })
  return catalog
}

export type Account = {
  signedIn: boolean
  username?: string
  /** A subscribed Puter account: premium models. */
  premium: boolean
  /** The free allowance (or credit) is spent for this month. */
  spent: boolean
}

/** Who is signed in to Puter, and on which plan. Never throws. */
export async function account(): Promise<Account> {
  try {
    const puter = await load()
    if (!puter.auth.isSignedIn()) return { signedIn: false, premium: false, spent: false }
    localStorage.setItem('morpha.puterUsed', '1')
    const [user, usage] = await Promise.all([puter.auth.getUser(), puter.auth.getMonthlyUsage().catch(() => null)])
    return {
      signedIn: true,
      username: user?.username,
      premium: Boolean(user?.subscribed),
      spent: usage ? usage.allowanceInfo.remaining <= 0 : false,
    }
  } catch {
    return { signedIn: false, premium: false, spent: false }
  }
}

/** Sign in to Puter. Opens Puter's own window, so call it from a click. */
export async function signIn(): Promise<Account> {
  const puter = await load()
  await puter.auth.signIn()
  // From now on the model menus load Puter at start, to list the chat models.
  localStorage.setItem('morpha.puterUsed', '1')
  const a = await account()
  pickSubs.forEach((f) => f())
  return a
}

export async function signOut(): Promise<void> {
  const puter = await load()
  puter.auth.signOut()
  pickSubs.forEach((f) => f())
}

/** The model a family answers with on this plan (see PREFER). */
export async function modelFor(family: FamilyId, premium: boolean): Promise<string | null> {
  const all = (await models())[family]
  if (!all?.length) return null
  // Llama is resold under many fine-tunes: Meta's own builds when there are any.
  const meta = family === 'llama' ? all.filter((id) => /meta-llama/i.test(id)) : []
  const ids = meta.length ? meta : all
  const want = PREFER[family][premium ? 'premium' : 'free']
  const hit = want.find((w) => ids.includes(w))
  if (hit) return hit
  // None of the usual ones: a light-sounding id for free, a big one for premium.
  const light = ids.find((id) => /nano|mini|lite|flash|haiku|small|fast|\b[1-9]b\b/i.test(id))
  const big = ids.find((id) => /pro\b|max|large|opus|ultra|405b|maverick/i.test(id)) ?? ids.find((id) => /70b|90b|120b/i.test(id))
  return (premium ? big : light) ?? ids[0]
}

// ---------------------------------------------------------------- the pick

const PICK_KEY = 'morpha.chatModel'

const OFF_KEY = 'morpha.chatOff'

/** Families disconnected in Customize, AI accounts: left out of the chat menu. */
function offSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OFF_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
export const isFamilyOn = (f: FamilyId): boolean => !offSet().has(f)
/** Connect or disconnect one family; the Puter sign-in itself is not touched. */
export function setFamilyOn(f: FamilyId, on: boolean): void {
  const off = offSet()
  if (on) off.delete(f)
  else off.add(f)
  localStorage.setItem(OFF_KEY, JSON.stringify([...off]))
  pickSubs.forEach((fn) => fn())
}

/** "morpha" (the local model, with its tools) or a connected family id. */
export function chatPick(): 'morpha' | FamilyId {
  const v = localStorage.getItem(PICK_KEY)
  return v && FAMILIES.some((f) => f.id === v) && isFamilyOn(v as FamilyId) ? (v as FamilyId) : 'morpha'
}
const pickSubs = new Set<() => void>()
export function setChatPick(v: 'morpha' | FamilyId): void {
  localStorage.setItem(PICK_KEY, v)
  pickSubs.forEach((f) => f())
}
export function onChatPick(f: () => void): () => void {
  pickSubs.add(f)
  return () => pickSubs.delete(f)
}

// ---------------------------------------------------------------- asking

/** Same rules as the bridge's chat view (bridge/server.mjs, PROMPT_CHAT). */
const SYSTEM =
  'You are Morpha, a personal assistant, answering in a chat window where your answer is read on screen. ' +
  'Begin with ONE short plain sentence saying what follows (only that sentence is spoken aloud), then a blank line, ' +
  'then the full content asked for, complete and as long as it needs, in clear Markdown: headings, lists, bold, tables, ' +
  'and fenced code blocks with the language. If you do not know, say so.'

const running = new Map<string, AbortController>()

/**
 * Ask the picked family in a chat session. `past` is the session's earlier
 * turns (the current question not included). Streams the words to onText and
 * resolves with the whole answer; a clear Error if it cannot answer.
 */
export async function chat(
  family: FamilyId,
  question: string,
  past: Turn[],
  onText: (delta: string) => void,
  session: string,
): Promise<{ text: string; model: string }> {
  const label = FAMILIES.find((f) => f.id === family)?.label ?? family
  // Your own API key first (Claude, ChatGPT, Gemini): the flagship model,
  // through the bridge. No key saved: on to Puter.
  const keyed = await chatWithKey(family, question, past, onText, session)
  if (keyed) return keyed
  const acct = await account()
  if (!acct.signedIn) {
    throw new Error(`To chat with ${label}, sign in to Puter first: the "Sign in" button above the chat (free, no card).`)
  }
  const model = await modelFor(family, acct.premium)
  if (!model) throw new Error(`Puter has no ${label} model right now. Pick another model above the chat.`)

  const messages = [
    { role: 'system', content: SYSTEM },
    ...past
      .filter((t) => t.text.trim())
      .slice(-20)
      .map((t) => ({ role: t.role === 'user' ? 'user' : 'assistant', content: t.text })),
    { role: 'user', content: question },
  ]

  running.get(session)?.abort()
  const stop = new AbortController()
  running.set(session, stop)
  const puter = await load()
  let text = ''
  let used: { inputTokens?: number; outputTokens?: number } | null = null
  try {
    const stream = await puter.ai.chat(messages as never, { model, stream: true, signal: stop.signal })
    for await (const part of stream as AsyncIterable<{ type?: string; text?: string; message?: string; usageDetails?: { inputTokens?: number; outputTokens?: number } }>) {
      if (part?.type === 'error') throw new Error(part.message ?? 'the model failed')
      if (part?.type === 'usage' && part.usageDetails) used = part.usageDetails
      if ((part?.type === 'text' || !part?.type) && part?.text) {
        text += part.text
        onText(part.text)
      }
    }
    // For the Model Usage panel: Puter's own count, else about 4 characters a token.
    const chars = messages.reduce((n, m) => n + String(m.content).length, 0)
    void reportUsage(family, used?.inputTokens ?? Math.ceil(chars / 4), used?.outputTokens ?? Math.ceil(text.length / 4))
    return { text, model }
  } catch (err) {
    if (stop.signal.aborted) return { text, model }
    const why = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err)
    if (acct.spent || /insufficient|funds|credit|allowance|upgrade|payment|quota/i.test(why)) {
      throw new Error(
        acct.premium
          ? `Your Puter credit is used up, so ${label} can't answer. Add credit on puter.com, or pick Morpha (local) above the chat.`
          : `This month's free Puter allowance is used up, so ${label} can't answer. Subscribe on puter.com for premium, or pick Morpha (local) above the chat.`,
      )
    }
    throw new Error(`${label} (${model}) failed: ${why}`)
  } finally {
    if (running.get(session) === stop) running.delete(session)
  }
}

/**
 * A chat answered with the user's own API key, by the bridge (bridge/chatkeys.mjs).
 * Null when the family has no key saved (the caller uses Puter instead).
 */
async function chatWithKey(
  family: FamilyId,
  question: string,
  past: Turn[],
  onText: (delta: string) => void,
  session: string,
): Promise<{ text: string; model: string } | null> {
  if (!KEYED_FAMILIES.includes(family)) return null
  running.get(session)?.abort()
  const stop = new AbortController()
  running.set(session, stop)
  try {
    const messages = [
      { role: 'system', content: SYSTEM },
      ...past.filter((t) => t.text.trim()).slice(-20).map((t) => ({ role: t.role === 'user' ? 'user' : 'assistant', content: t.text })),
      { role: 'user', content: question },
    ]
    const r = await bfetch(`${BRIDGE_HTTP_URL}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ family, messages }),
      signal: stop.signal,
    })
    if (r.status === 409) return null
    if (!r.ok || !r.body) throw new Error(`The bridge could not start the chat (HTTP ${r.status}).`)
    const model = r.headers.get('x-chat-model') ?? ''
    const reader = r.body.getReader()
    const dec = new TextDecoder()
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = dec.decode(value, { stream: true })
      // A failure after the answer began comes marked at the end.
      const bad = chunk.indexOf('\u0000ERROR:')
      if (bad >= 0) {
        if (bad > 0) onText(chunk.slice(0, bad))
        throw new Error(chunk.slice(bad + 7).trim())
      }
      text += chunk
      onText(chunk)
    }
    return { text, model }
  } catch (err) {
    if (stop.signal.aborted) return { text: '', model: '' }
    throw err
  } finally {
    if (running.get(session) === stop) running.delete(session)
  }
}

/** The families an API key can answer (bridge/chatkeys.mjs, CHAT_KEYED). */
export const KEYED_FAMILIES: FamilyId[] = ['claude', 'chatgpt', 'gemini']
/** The key each keyed family uses, as saved by the bridge (POST /keys). */
export const KEY_ID: Record<string, string> = { claude: 'anthropic', chatgpt: 'openai', gemini: 'gemini' }

/** What the bridge knows: your plans, which families have a key, and each key's model. */
export type Plans = {
  plans: { claude: string | null; chatgpt: string | null; gemini: string | null; at: string | null }
  keys: Record<string, boolean>
  models: Record<string, string | null>
  signIn: { site: string | null; state: string | null }
}
export async function plans(check = false): Promise<Plans | null> {
  try {
    const r = await bfetch(`${BRIDGE_HTTP_URL}/plans${check ? '?check=1' : ''}`, { cache: 'no-store' })
    return r.ok ? ((await r.json()) as Plans) : null
  } catch {
    return null
  }
}
/** Sign in to Claude or ChatGPT in MORPHA's window, so the plan can be read. */
export async function signInForPlan(site: 'claude' | 'chatgpt'): Promise<boolean> {
  const r = await bfetch(`${BRIDGE_HTTP_URL}/plans/signin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ site }),
  }).catch(() => null)
  return Boolean(r?.ok)
}
/** Save (a string) or remove (null) a family's API key. */
export async function saveChatKey(family: FamilyId, key: string | null): Promise<boolean> {
  const r = await bfetch(`${BRIDGE_HTTP_URL}/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ [KEY_ID[family]]: key }),
  }).catch(() => null)
  pickSubs.forEach((f) => f())
  return Boolean(r?.ok)
}

/**
 * How a family answers, in words: your plan, then the way —
 * "Claude Pro · API key (claude-opus-5-5)" or "ChatGPT Plus · via Puter Free".
 * A plan alone cannot answer in an app; a key or Puter does.
 */
export function describe(family: FamilyId, p: Plans | null, puter: Account | null): { text: string; kind: 'pro' | 'free' | 'other' } {
  const label = FAMILIES.find((f) => f.id === family)?.label ?? family
  const plan = (p?.plans as Record<string, string | null> | undefined)?.[family] ?? null
  const mine = plan ? `${family === 'gemini' && /Google/.test(plan) ? plan : `${label} ${plan}`}` : ''
  if (p?.keys?.[family]) {
    const m = p.models?.[family]
    return { text: [mine, `API key${m ? ` (${m})` : ''}`].filter(Boolean).join(' · '), kind: 'pro' }
  }
  const via = !puter?.signedIn ? 'Puter: not signed in' : puter.spent ? 'Puter allowance used' : puter.premium ? 'via Puter Premium' : 'via Puter Free'
  return { text: [mine, via].filter(Boolean).join(' · '), kind: puter?.premium ? 'pro' : puter?.signedIn ? 'free' : 'other' }
}

/** A chat answer's tokens, counted by the bridge under "chat:<family>" (Model Usage). */
async function reportUsage(family: FamilyId, input: number, output: number): Promise<void> {
  await bfetch(`${BRIDGE_HTTP_URL}/usage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ brain: `chat:${family}`, input, output }),
  }).catch(() => undefined)
}

export type Plan = Account & {
  /** Share of this month's Puter allowance (free, or paid credit) used, 0–100; null if unknown. */
  pct: number | null
}

/**
 * The Puter plan for the Model Usage panel: Free or Premium and how much of
 * this month's allowance is used. Null when Puter was never signed in (its
 * library is not loaded just for this).
 */
export async function plan(): Promise<Plan | null> {
  if (localStorage.getItem('morpha.puterUsed') !== '1') return null
  const a = await account()
  if (!a.signedIn) return { ...a, pct: null }
  try {
    const puter = await load()
    const { monthUsageAllowance: all, remaining } = (await puter.auth.getMonthlyUsage()).allowanceInfo
    return { ...a, pct: all > 0 ? Math.max(0, Math.min(100, Math.round(((all - remaining) / all) * 1000) / 10)) : null }
  } catch {
    return { ...a, pct: null }
  }
}

/** Stop the chat answer in progress in a session (the window's Stop). */
export function cancelChat(session: string): void {
  running.get(session)?.abort()
}
