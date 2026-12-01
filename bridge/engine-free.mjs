/**
 * The free engine: the Vercel AI SDK running a free model (the local Ollama
 * model by default, or OpenRouter, Mistral or Cerebras), with tools. The
 * bridge sends every question here. Try it:
 *
 *   node bridge/engine-free.mjs "what time is it?"
 *
 * The key comes from ~/.jarvis/keys.json (read by brain.mjs), as the app does.
 */
import { generateText, jsonSchema, streamText, stepCountIs, tool } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { z } from 'zod'
import { brainState, readKeys } from './brain.mjs'
import { hasGpu, installedModels, startOllama } from './ollama.mjs'
import { pcServer } from './pc.mjs'
import { assistantServer } from './assistant.mjs'
import { chromeServer } from './chrome.mjs'
import { whatsappServer } from './whatsapp.mjs'
import { creatorServer } from './creator.mjs'
import { customizeServer } from './customize.mjs'
import { extrasServer } from './extras.mjs'
import { newsServer } from './news.mjs'
import { displayServer } from './panels.mjs'
import { skillsServer } from './skills.mjs'
import { socialServer } from './social.mjs'
import { uiServer } from './ui.mjs'
import { visionServer } from './vision.mjs'

/**
 * The free model writes a piece of text (a message, a reply, a note) and
 * nothing else: no tools, one step. Null if the model cannot answer.
 */
export async function writeText(instruction) {
  try {
    await ensureLocal()
    const r = await generateText({
      model: freeModel(),
      system: 'Write only the text requested, ready to use as it is. No preface, no quotes.',
      prompt: instruction,
      providerOptions: NO_THINKING,
    })
    return r.text.trim() || null
  } catch {
    return null
  }
}

/**
 * Automations run on the local model, online or not, so Ollama is started for
 * them (the bridge itself starts it only while the menu's brain is Local:
 * online, automations found it stopped and failed). Resolves at once if it is up.
 */
async function ensureLocal() {
  if ((process.env.JARVIS_ENGINE ?? 'ollama') === 'ollama') await startOllama()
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
    // includeUsage: a streamed answer reports its tokens (Model Usage, under Local).
    const local = createOpenAICompatible({ name: 'ollama', baseURL: 'http://127.0.0.1:11434/v1', apiKey: 'ollama', includeUsage: true })
    // The installed model brain.mjs picked (qwen3.5:4b with a graphics
    // card, qwen3:0.6b without: the ones the installer downloads), else that one by name.
    return local(process.env.JARVIS_OLLAMA_MODEL ?? brainState().model ?? (hasGpu() ? 'qwen3.5:4b' : 'qwen3:0.6b'))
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
      'Write a piece of text: a message, a reply, an email, a note. Give the full instruction, ' +
      'including the recipient and every fact the text should mention. Use the returned text exactly as it is.',
    inputSchema: z.object({ instruction: z.string() }),
    execute: async ({ instruction }) =>
      (await writeText(instruction)) ?? 'The writer is not available right now; write the text yourself.',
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
 * Pictures. The local model reads text only, so an image a tool returns (the
 * camera, a screenshot, frames from a video) is described in words by a vision
 * model in Ollama, if one is installed, and the description is what the model
 * gets. Without one, the tool says so, so the model does not make up what it saw.
 */
const VISION_NAME = /(vl\b|vl:|-vl|vision|llava|gemma3:(4b|12b|27b)|qwen3.5|gemma4|minicpm-v|moondream|bakllava)/i

function visionModel() {
  if (process.env.JARVIS_VISION_MODEL) return process.env.JARVIS_VISION_MODEL
  return installedModels().find((m) => VISION_NAME.test(m)) ?? null
}

async function describeImage(data, hint) {
  const model = visionModel()
  if (!model) {
    return 'An image came back, but no model on this PC can see images, so tell the user you cannot see it. ' +
      '(A vision model can be added with: ollama pull qwen2.5vl:3b)'
  }
  try {
    await startOllama()
    const base = process.env.JARVIS_OLLAMA_URL ?? 'http://127.0.0.1:11434'
    const r = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{
          role: 'user',
          content: `Describe this image in detail for someone who cannot see it: what is in it, any text in it word for word, colours, people and what they are doing. ${hint}`.trim(),
          images: [String(data).replace(/^data:[^,]*,/, '')],
        }],
      }),
      signal: AbortSignal.timeout(180_000),
    })
    const j = await r.json()
    const said = j?.message?.content?.trim()
    return said ? `What the image shows (described by ${model}): ${said}` : `The image could not be described${j?.error ? `: ${j.error}` : ''}.`
  } catch (err) {
    return `The image could not be described: ${err.message}`
  }
}

/**
 * Short tool descriptions, for the local model. On a PC without a graphics
 * card, the model reads the prompt at a few hundred tokens a second, so the
 * tools' descriptions were most of the wait (the screen panel's alone was
 * 4,000 tokens). Each description is cut to its first sentence (at most 200
 * characters) and each input's to 90; the full rules still check the input
 * before the tool runs. JARVIS_LEAN_TOOLS=0 sends the full descriptions.
 */
const leanTools = () =>
  process.env.JARVIS_LEAN_TOOLS ? process.env.JARVIS_LEAN_TOOLS === '1' : (process.env.JARVIS_ENGINE ?? 'ollama') === 'ollama'

/** As many whole sentences as fit in `max` characters (the first one cut if it alone is longer). */
function shorten(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  const sentences = s.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) ?? [s]
  let out = ''
  for (const one of sentences) {
    if ((out + one).trim().length > max) break
    out += one
  }
  out = out.trim()
  if (!out) out = s.slice(0, max - 1).replace(/\s\S*$/, '') + '…'
  return out
}

/**
 * With the local model, a very long tool result is cut so that several of them
 * still fit the context (32,768 tokens, about 110,000 characters). With a
 * graphics card 12,000 characters each; without one 2,500, as reading a result
 * back there costs about a minute per 4,000 characters. JARVIS_RESULT_MAX overrides.
 */
const resultMax = () => Number(process.env.JARVIS_RESULT_MAX) || (hasGpu() ? 12000 : 2500)
function trimResult(text) {
  const RESULT_MAX = resultMax()
  if (!leanTools() || text.length <= RESULT_MAX) return text
  return `${text.slice(0, RESULT_MAX)}\n(${text.length - RESULT_MAX} more characters not shown)`
}

function leanSchema(js) {
  if (Array.isArray(js)) return js.map(leanSchema)
  if (!js || typeof js !== 'object') return js
  const out = {}
  for (const [k, v] of Object.entries(js)) {
    if (k === '$schema') continue
    if (k === 'description' && typeof v === 'string') out[k] = shorten(v, 90)
    // Inside `properties` the keys are input names (one may be called
    // "description"), each with its own schema.
    else if ((k === 'properties' || k === '$defs' || k === 'definitions') && v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = Object.fromEntries(Object.entries(v).map(([name, schema]) => [name, leanSchema(schema)]))
    } else out[k] = leanSchema(v)
  }
  return out
}

/** The description and input schema a tool is sent with, as the model sees them. */
function toolSpec(d) {
  const shape = z.object(d.inputSchema)
  if (!leanTools()) return { description: d.description, schema: shape, json: z.toJSONSchema(shape) }
  const json = leanSchema(z.toJSONSchema(shape))
  return { description: shorten(d.description, 200), schema: jsonSchema(json), json, shape }
}

/** Morpha's tool definitions (name, description, zod shape, handler) as AI SDK tools. */
export function toAiTools(defs) {
  const out = {}
  for (const d of defs) {
    const spec = toolSpec(d)
    out[d.name] = tool({
      description: spec.description,
      inputSchema: spec.schema,
      execute: async (raw) => {
        // Short schema sent: the input is checked here against the full one,
        // with its defaults, as before.
        let args = raw
        if (spec.shape) {
          const parsed = spec.shape.safeParse(raw ?? {})
          if (!parsed.success) return `Error: the input does not fit ${d.name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}`
          args = parsed.data
        }
        const r = await d.handler(args, {})
        const parts = []
        for (const c of r?.content ?? []) {
          if (c.type === 'image' && c.data) parts.push(await describeImage(c.data, parts.join(' ')))
          else if (c.text) parts.push(c.text)
        }
        const text = trimResult(parts.join('\n').trim())
        return r?.isError ? `Error: ${text}` : text || 'done'
      },
    })
  }
  return out
}

/**
 * What the server hands over for one window, so the tools that reach the window
 * work: panels and blades on the HUD, interface changes, and requests the window
 * answers (a camera frame, a recording). `disabled` is the features switched off
 * in setup ('pc', 'browser', 'whatsapp', 'camera', 'interface').
 */
const NO_WINDOW = {
  emit: () => {},
  emitBlade: () => {},
  ui: () => {},
  ask: async () => {
    throw new Error('the interface is not connected')
  },
  disabled: new Set(),
}

/**
 * Every tool group, built once per window. Writes are on, as the app runs
 * (npm start -- --writes): file actions, sending and reminders need it.
 * Each group carries its tools and roughly how many tokens their schemas take.
 */
const builtGroups = new WeakMap()

function groupsFor(ctx) {
  const have = builtGroups.get(ctx)
  if (have) return have
  const off = ctx.disabled ?? new Set()
  const servers = {
    assistant: assistantServer({ allowWrites: true }),
    ...(process.platform === 'win32' && !off.has('pc') ? { pc: pcServer({ allowWrites: true }) } : {}),
    ...(off.has('browser') ? {} : { chrome: chromeServer({ allowWrites: true }) }),
    ...(off.has('whatsapp') ? {} : { whatsapp: whatsappServer({ allowWrites: true }) }),
    creator: creatorServer(),
    customize: customizeServer({ ask: ctx.ask, allowWrites: true }),
    extras: extrasServer(),
    news: newsServer(),
    display: displayServer(ctx.emit, ctx.emitBlade, { camera: !off.has('camera') }),
    skills: skillsServer(),
    social: socialServer(),
    ...(off.has('interface') ? {} : { ui: uiServer(ctx.ui) }),
    ...(off.has('camera') ? {} : { vision: visionServer(ctx.ask) }),
  }
  const groups = {}
  for (const [name, server] of Object.entries(servers)) {
    const chars = server.tools.reduce((n, t) => {
      const spec = toolSpec(t)
      return n + t.name.length + spec.description.length + JSON.stringify(spec.json).length
    }, 0)
    groups[name] = { tools: toAiTools(server.tools), tokens: Math.round(chars / 3.5) }
  }
  builtGroups.set(ctx, groups)
  return groups
}

/**
 * Which tool groups a question needs. All of them together are about 28,000
 * tokens, most of the local model's context (32,768), and a small model picks
 * tools badly from a list of 140. So each question gets the always-on tools
 * (writing, the clock, battery, memory, reminders, weather) plus the groups its
 * words point to, in the order they come up, within a token budget.
 */
const ROUTES = [
  // Always included; listed so a question about them gets nothing else.
  ['assistant', /\b(remind|reminder|reminders|timer|alarm|remember|forget|recall|weather|temperature|rain|forecast|where am i|my location|history)\b/],
  ['whatsapp', /\b(whats ?app|message|messages|msg|text (him|her|them|to)|send (a |this |that |it )?(to|message|file|photo)|chat with|unread|reply to)\b/],
  ['chrome', /\b(browser|chrome|tab|tabs|website|web ?site|web ?page|page|click|scroll|fill|form|log ?in|sign ?in|url|https?:|www\.|\.com|\.in|amazon|flipkart|gmail|youtube)\b/],
  ['pc', /\b(open|close|launch|start|quit|app|apps|application|file|files|folder|folders|zip|unzip|clipboard|copy|paste|volume|mute|unmute|play|pause|resume|next|previous|song|music|media|lock|powershell|command|terminal|explorer|desktop|downloads|documents|delete|move|rename|undo|selected)\b/],
  ['creator', /\b(image|images|picture|photo|pic|draw|drawing|logo|poster|thumbnail|video|videos|reel|reels|clip|clips|voice ?over|narrat\w*|story|character|characters|animation|flow|veo|generate|(?:create|build|make|design|code)\b[^.?!]{0,40}?\b(?:website|web ?site|web ?page|landing page|portfolio)|landing page|chatgpt|gemini)\b/],
  ['skills', /\b(search|look up|lookup|google|find out|who is|who was|what is|what are|latest|web|online|internet|read (this|the|that) (page|link|article)|download|python|calculate|compute|presentation|ppt|powerpoint|slides|spreadsheet|excel|xlsx|word (doc|document|file)|docx|report|resize|crop|edit (the |this |my )?(image|photo|picture))\b/],
  ['extras', /\b(currency|convert|rupees?|dollars?|euros?|usd|inr|define|definition|meaning|qr|organi[sz]e|tidy|clean up|text in (the |this )?(image|picture|photo|screenshot)|ocr|transcript|subtitles|captions|route|distance|how far|routine|routines|every (day|morning|evening|night|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/],
  ['news', /\b(news|headlines?|happening|current events)\b/],
  ['display', /\b(show|display|panel|chart|graph|table|map|compare|comparison|dashboard|visuali[sz]e|on (the )?screen)\b/],
  ['ui', /\b(theme|reactor|orbit|effect|effects|hud|interface|colou?r|glow|ui)\b/],
  ['customize', /\b(voice|accent|layout|style|restyle|font|customi[sz]e|transcribe|recording|audio)\b/],
  ['social', /\b(instagram|insta|tiktok|twitter|x\.com|facebook|youtu\.?be|shorts|link|post)\b/],
  ['vision', /\b(camera|webcam|look at|see me|can you see|what am i|holding|in front of|how do i look|watch me|my form)\b/],
]
/** Used when a question names nothing: the PC and the web cover most requests. */
const FALLBACK = ['pc', 'skills']
const ALWAYS = ['assistant']

export function pickGroups(question, groups, budget = Number(process.env.JARVIS_TOOL_TOKENS) || 9000) {
  // Only the user's words decide, not the local-time line the bridge adds.
  const text = String(question).replace(/^\[Local time:[^\]]*\]\s*/, '').toLowerCase()
  const hits = ROUTES.map(([name, re]) => [name, text.search(re)])
    .filter(([name, at]) => at >= 0 && groups[name])
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name)
  const wanted = hits.length ? hits : FALLBACK.filter((n) => groups[n])
  const picked = []
  let used = 0
  for (const name of wanted) {
    if (ALWAYS.includes(name)) continue
    // A group that does not fit is left out; a smaller one after it may still fit.
    if (used + groups[name].tokens > budget) continue
    picked.push(name)
    used += groups[name].tokens
  }
  return [...ALWAYS.filter((n) => groups[n]), ...picked]
}

/** One line per group, so the model knows which tool the request is about. */
const HINTS = {
  pc: 'apps, files, folders, clipboard and media on this PC: the PC tools',
  chrome: 'web pages in the browser: the chrome_* tools',
  whatsapp: 'WhatsApp: the WhatsApp tools (find_contact, send_message, read_chat, unread)',
  creator: 'making images, videos, reels, voiceovers, websites: the creator tools',
  skills: 'facts, the web, documents, spreadsheets, presentations, Python: web_search and the document tools',
  extras: 'currency, definitions, QR codes, folder tidying, text in images, routes, routines: the extras tools',
  news: 'news: news_headlines or news_search',
  display: 'showing something on screen (a table, list, chart, map, comparison): call display with it',
  ui: 'the look of the interface (theme, colour, reactor, effects): the ui_* tools',
  customize: "Morpha's own voice, layout or style: the voice_* and ui_layout_*/ui_style_* tools",
  social: 'a social media or video link: review_link',
  vision: 'looking through the camera: look (one picture) or watch (a few seconds)',
}

/**
 * The instructions stay the same for every question, and the hints go with the
 * question, after the tools: Ollama then reuses the part of the prompt it has
 * already read (instructions and tools) when the next question needs the same
 * tools, which on a CPU is most of the wait.
 */
const SYSTEM =
  'You are Morpha, a personal assistant. Carry out the automation with your tools. ' +
  'When a piece of text must be written (a message, a reply, a note), call write_text and use its output as it is; ' +
  'if you did, put that text in your answer word for word. ' +
  'Earlier messages are what was said before in this conversation: use them for "it", "that", "the video you just made". ' +
  'They may be out of date: anything that changes (credits, messages, weather, files, the time) is checked with its tool again. ' +
  'Answer briefly. Never repeat a long tool result (a list of files, search results, a page): ' +
  'give its gist in one or two sentences, such as how many items and the few that matter.'

/** The always-on group's hint: only when the question is about it. */
const ASSISTANT_HINT =
  'reminders, timers, what you remember, weather, location: the assistant tools (list_reminders, set_reminder, cancel_reminder, recall, remember, weather). Check with them; do not guess'

function promptFor(question, names) {
  const words = String(question).replace(/^\[Local time:[^\]]*\]\s*/, '').toLowerCase()
  const aboutAssistant = ROUTES.find(([n]) => n === 'assistant')[1].test(words)
  const hints = [...(aboutAssistant ? [ASSISTANT_HINT] : []), ...names.filter((n) => HINTS[n]).map((n) => HINTS[n])].map((h) => `- ${h}`)
  return hints.length ? `${question}\n\n(This request is about:\n${hints.join('\n')})` : question
}

/** No hidden reasoning before the answer: qwen3's small models think by default, which took seconds per step. */
const NO_THINKING = { ollama: { reasoningEffort: 'none' } }

/** The tools for one question: the always-on ones plus the groups it needs. */
export function toolsFor(question, ctx = NO_WINDOW) {
  const groups = groupsFor(ctx)
  const names = pickGroups(question, groups)
  return { names, tools: Object.assign({}, tools, ...names.map((n) => groups[n].tools)) }
}

const LIMIT = /rate limit|429|quota|free-models-per-day|too many requests/i

/** True if an error (or the errors inside a retry error) is a usage limit. */
export function isLimit(err) {
  const texts = [String(err?.message ?? err), String(err?.cause?.message ?? '')]
  for (const e of err?.errors ?? []) texts.push(String(e?.message ?? ''))
  return texts.some((t) => LIMIT.test(t))
}

/** "Make a reel …", "a 3-scene video …", "a short film in four scenes". */
export function isReelRequest(question) {
  const t = String(question).replace(/^\[Local time:[^\]]*\]\s*/, '').toLowerCase()
  return /\breels?\b/.test(t) || /\b(\d+|two|three|four|five|six|several|multiple)[- ]scenes?\b/.test(t) || /\bin (\d+|two|three|four|five|six) scenes\b/.test(t)
}

/**
 * What is sent to the model for one question (the same for ask and askStreaming).
 * `history`: the session's last exchanges ({ user, reply }), so a follow-up
 * ("edit the video you just made", "send it to Amma") knows what "it" is. The
 * tools are picked from this question's words first, then the last one's, so
 * "now edit it" still gets the creator tools.
 */
export function requestFor(question, ctx = NO_WINDOW, history = []) {
  const recent = history.slice(-4)
  const lastAsked = recent.at(-1)?.user
  const picked = toolsFor(lastAsked ? `${question}\n${lastAsked}` : question, ctx)
  // A reel (or a video of several scenes) is ONE make_reel call: it makes every
  // scene itself. Offered single clips and pictures too, the model made each
  // scene first and then the reel made them again (48 Flow credits for a
  // 2-scene reel instead of 24), so for a reel they are not offered.
  if (isReelRequest(question)) {
    const { generate_video_clip, generate_image, ...rest } = picked.tools
    picked.tools = rest
  }
  const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n)}…` : String(s))
  const messages = [
    ...recent.flatMap((x) => [
      { role: 'user', content: clip(x.user, 500) },
      { role: 'assistant', content: clip(x.reply, 700) },
    ]),
    { role: 'user', content: promptFor(question, picked.names) },
  ]
  return {
    names: picked.names,
    options: {
      model: freeModel(),
      tools: picked.tools,
      // No step limit: the model is local, so a step costs only time, and an
      // automation runs until it is done. Stop in the window ends one that
      // loops. JARVIS_MAX_STEPS sets a limit.
      stopWhen: stepCountIs(Number(process.env.JARVIS_MAX_STEPS) || Infinity),
      system: SYSTEM,
      messages,
      providerOptions: NO_THINKING,
      // No cap on the tokens a step may write: the local model has no limit,
      // and a step that writes content (a document, a table, a website) needs
      // all it takes. The answer itself stays short: the instructions ask for
      // that. JARVIS_MAX_OUTPUT sets a cap.
      // Temperature 0: the small model takes its most likely tool every time,
      // instead of now and then none.
      ...(Number(process.env.JARVIS_MAX_OUTPUT) > 0 ? { maxOutputTokens: Number(process.env.JARVIS_MAX_OUTPUT) } : {}),
      ...(leanTools() ? { temperature: 0 } : {}),
    },
  }
}

/**
 * Ask the free model a question; it may call tools along the way.
 * A usage limit is not an error: it returns { limited: true } with a sentence
 * the app can show, so the caller can move to another model.
 */
export async function ask(question, ctx = NO_WINDOW, history = []) {
  try {
    await ensureLocal()
    const r = await generateText(requestFor(question, ctx, history).options)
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
 * at the end.
 */
export async function askStreaming(question, send, signal, ctx = NO_WINDOW, history = []) {
  try {
    await ensureLocal()
    const req = requestFor(question, ctx, history)
    console.log(`[jarvis] tools for this question: ${req.names.join(', ')}`)
    const r = streamText({ ...req.options, abortSignal: signal })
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
    // Every step's tokens, for the Model Usage panel (counted under Local).
    const usage = await Promise.resolve(r.totalUsage).catch(() => null)
    return { limited: false, text, usage }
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
  // The Ollama server this run started kept it waiting; the bridge stops it once idle.
  process.exit(0)
}
