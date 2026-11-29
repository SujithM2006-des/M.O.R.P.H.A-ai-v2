/**
 * Prototype of the free engine: the Vercel AI SDK running a free model through
 * OpenRouter, with tools. Not wired into the app yet (the app still runs on
 * the Claude Agent SDK). Try it:
 *
 *   node bridge/engine-free.mjs "what time is it?"
 *
 * The key comes from ~/.jarvis/keys.json (read by brain.mjs), as the app does.
 */
import { generateText, streamText, stepCountIs, tool } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { z } from 'zod'
import { readKeys } from './brain.mjs'
import { pcServer, pcToolDefs } from './pc.mjs'
import { assistantServer, assistantToolDefs } from './assistant.mjs'
import { chromeServer, chromeToolDefs } from './chrome.mjs'
import { whatsappServer, whatsappToolDefs } from './whatsapp.mjs'
import { query } from '@anthropic-ai/claude-agent-sdk'

/**
 * Claude writes a piece of text (a message, a reply, a note) and nothing else:
 * no tools, one turn. Null if Claude cannot answer (not signed in, at its limit).
 */
export async function claudeWrite(instruction) {
  let text = null
  try {
    for await (const msg of query({
      prompt: `Write only the text requested, ready to use as it is. No preface, no quotes.\n\n${instruction}`,
      options: { tools: [], maxTurns: 1 },
    })) {
      if (msg.type === 'result' && msg.subtype === 'success') text = String(msg.result ?? '').trim()
    }
  } catch {
    text = null
  }
  return text || null
}

/** A free model with tool support on OpenRouter; JARVIS_FREE_MODEL overrides. */
const MODEL = process.env.JARVIS_FREE_MODEL ?? 'nvidia/nemotron-3.5-super-vl:free'

export function freeModel() {
  // Default: the local model (no daily limit, no card). JARVIS_ENGINE picks another.
  if (!process.env.JARVIS_ENGINE) process.env.JARVIS_ENGINE = 'ollama'
  // JARVIS_ENGINE=mistral: Mistral's hosted models (free plan, no card; needs MISTRAL_API_KEY).
  if (process.env.JARVIS_ENGINE === 'mistral') {
    const key = process.env.MISTRAL_API_KEY
    if (!key) throw new Error('Set MISTRAL_API_KEY to use Mistral.')
    const mistral = createOpenAICompatible({ name: 'mistral', baseURL: 'https://api.mistral.ai/v1', apiKey: key })
    return mistral(process.env.JARVIS_MISTRAL_MODEL ?? 'mistral-small-latest')
  }
  // JARVIS_ENGINE=cerebras: Cerebras's fast hosted models (needs CEREBRAS_API_KEY).
  if (process.env.JARVIS_ENGINE === 'cerebras') {
    const key = process.env.CEREBRAS_API_KEY
    if (!key) throw new Error('Set CEREBRAS_API_KEY to use Cerebras.')
    const cerebras = createOpenAICompatible({ name: 'cerebras', baseURL: 'https://api.cerebras.ai/v1', apiKey: key })
    return cerebras(process.env.JARVIS_CEREBRAS_MODEL ?? 'llama3.1-8b')
  }
  // JARVIS_ENGINE=ollama: the local model (no daily limit; slower, weaker at tools).
  if (process.env.JARVIS_ENGINE === 'ollama') {
    const local = createOpenAICompatible({ name: 'ollama', baseURL: 'http://127.0.0.1:11434/v1', apiKey: 'ollama' })
    return local(process.env.JARVIS_OLLAMA_MODEL ?? 'qwen3:1.7b')
  }
  const key = readKeys().openrouter?.key
  if (!key) throw new Error('No OpenRouter key saved: sign in to OpenRouter in Customize first.')
  const provider = createOpenAICompatible({ name: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', apiKey: key })
  return provider(MODEL)
}

/** The first two tools, as a test: the clock and the PC's battery. */
export const tools = {
  write_text: tool({
    description:
      'Have Claude write a piece of text: a message, a reply, an email, a note. Give the full instruction, ' +
      'including the recipient and every fact the text should mention. Use the returned text exactly as it is.',
    inputSchema: z.object({ instruction: z.string() }),
    execute: async ({ instruction }) =>
      (await claudeWrite(instruction)) ?? 'Claude is not available right now; write the text yourself.',
  }),
  current_time: tool({
    description: 'The current local date and time.',
    inputSchema: z.object({}),
    execute: async () => new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' }),
  }),
  battery_status: tool({
    description: 'The PC battery level and whether it is charging.',
    inputSchema: z.object({}),
    execute: async () => {
      const { execFile } = await import('node:child_process')
      const script = "$b = Get-CimInstance Win32_Battery; if ($b) { \"$($b.EstimatedChargeRemaining)% \" + $(if ($b.BatteryStatus -eq 2) {'charging'} else {'not charging'}) } else { 'no battery found' }"
      return new Promise((resolve) =>
        execFile('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 15000 }, (err, out) =>
          resolve(err ? `could not read: ${err.message}` : out.trim()),
        ),
      )
    },
  }),
}

/**
 * Morpha's PC tools, converted for the AI SDK. Read-only (writes off, the app's
 * default): pcServer() builds the list, pcToolDefs() reads it.
 */
export function pcAiTools() {
  // Writes on, as the app runs (npm start -- --writes): file actions need it.
  pcServer({ allowWrites: true })
  return toAiTools(pcToolDefs())
}

/** Morpha's tool definitions (name, description, zod shape, handler) as AI SDK tools. */
export function toAiTools(defs) {
  const out = {}
  for (const d of defs) {
    out[d.name] = tool({
      description: d.description,
      inputSchema: z.object(d.inputSchema),
      execute: async (args) => {
        const r = await d.handler(args, {})
        const text = (r?.content ?? []).map((c) => c.text ?? '').join('\n').trim()
        return r?.isError ? `Error: ${text}` : text || 'done'
      },
    })
  }
  return out
}

/**
 * The reminder, timer, memory, weather and news tools. The app runs with writes
 * on (npm start -- --writes), and reminders are what the user asked for, so writes
 * are on here too.
 */
export function assistantAiTools() {
  assistantServer({ allowWrites: true })
  return toAiTools(assistantToolDefs())
}

/**
 * The browser (your Chrome window) and WhatsApp Web. They run inside the bridge,
 * with the connections it already holds, so this works from the app, not the
 * command line.
 */
export function browserAiTools() {
  chromeServer({ allowWrites: true })
  whatsappServer({ allowWrites: true })
  return toAiTools([...chromeToolDefs(), ...whatsappToolDefs()])
}

/** Every tool the free engine has. */
export function allAiTools() {
  return { ...tools, ...pcAiTools(), ...assistantAiTools(), ...browserAiTools() }
}

const LIMIT = /rate limit|429|quota|free-models-per-day|too many requests/i

/** True if an error (or the errors inside a retry error) is a usage limit. */
export function isLimit(err) {
  const texts = [String(err?.message ?? err), String(err?.cause?.message ?? '')]
  for (const e of err?.errors ?? []) texts.push(String(e?.message ?? ''))
  return texts.some((t) => LIMIT.test(t))
}

/**
 * Ask the free model a question; it may call tools along the way.
 * A usage limit is not an error: it returns { limited: true } with a sentence
 * the app can show, so the caller can move to another model.
 */
export async function ask(question) {
  try {
    const r = await generateText({
      model: freeModel(),
      tools: allAiTools(),
      stopWhen: stepCountIs(4),
      system:
        'You are Morpha, a personal assistant. Carry out the automation with your tools. ' +
        'When a piece of text must be written (a message, a reply, a note), call write_text and use its output as it is. ' +
        'In your answer, include that text in full, word for word, then any other result the user asked for. ' +
        'Answer briefly.',
      prompt: question,
    })
    return { limited: false, text: r.text, calls: r.steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)), usage: r.usage }
  } catch (err) {
    if (isLimit(err)) {
      return { limited: true, text: `${MODEL} has reached its usage limit for now. Try again later, or pick another model.`, calls: [] }
    }
    throw err
  }
}

/**
 * The same question, streamed in the window's own message format: { type:'text', delta }
 * as the words come, { type:'tool', name } for each tool used, and { type:'done', text }
 * at the end. The window reads these exactly as it reads the Claude engine's messages.
 */
export async function askStreaming(question, send, signal) {
  try {
    const r = streamText({
      model: freeModel(),
      tools: allAiTools(),
      abortSignal: signal,
      stopWhen: stepCountIs(4),
      system:
        'You are Morpha, a personal assistant. Carry out the automation with your tools. ' +
        'When a piece of text must be written (a message, a reply, a note), call write_text and use its output as it is. ' +
        'In your answer, include that text in full, word for word, then any other result the user asked for. ' +
        'Answer briefly.',
      prompt: question,
    })
    let text = ''
    for await (const part of r.fullStream) {
      if (part.type === 'text-delta') {
        const delta = part.text ?? part.delta ?? ''
        text += delta
        send({ type: 'text', delta })
      } else if (part.type === 'tool-call') {
        send({ type: 'tool', name: part.toolName })
      }
    }
    // Stopped from the window: the stream just ends, so say so in the reply.
    if (signal?.aborted) {
      const stopped = text ? `${text}\n\n(stopped)` : 'Stopped.'
      send({ type: 'done', text: stopped })
      return { limited: false, text: stopped }
    }
    send({ type: 'done', text })
    return { limited: false, text }
  } catch (err) {
    if (signal?.aborted) {
      // Stopped on purpose (the window's Stop button): end the reply cleanly.
      send({ type: 'done', text: 'Stopped.' })
      return { limited: false, text: 'Stopped.' }
    }
    if (isLimit(err)) {
      const text = `${MODEL} has reached its usage limit for now. Try again later, or pick another model.`
      send({ type: 'done', text })
      return { limited: true, text }
    }
    send({ type: 'done', text: `The automation engine failed: ${String(err.message ?? err).split('\n')[0]}` })
    throw err
  }
}

// Run from the command line: node bridge/engine-free.mjs "question"
if (process.argv[1]?.replace(/\\/g, '/').endsWith('bridge/engine-free.mjs')) {
  const q = process.argv.slice(2).join(' ') || 'What time is it and how much battery is left?'
  const out = await ask(q)
  console.log(JSON.stringify(out, null, 2))
}
