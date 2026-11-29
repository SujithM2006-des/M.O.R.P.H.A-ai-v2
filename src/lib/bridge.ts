import type { Blade, Panel } from '../store'
import { BRIDGE_WS_URL } from '../config'
import { bridgeSocketUrl } from './bridgeAuth'
import { setOfflineVoice } from './tts'

export type AskHandlers = {
  /** Fires for each chunk of the spoken answer. */
  onText: (delta: string) => void
  /** Fires when a tool starts running. */
  onTool: (name: string) => void
}

/**
 * Client for the local bridge (see bridge/server.mjs).
 *
 * Same `ask()` shape as the browser-direct path, so App.tsx doesn't care which
 * brain is behind it. The difference is what's reachable: this one runs on your
 * machine, so every MCP server in your Claude Code config is in play.
 *
 * The socket is the session. The bridge holds one Claude Agent SDK query per
 * connection and the whole conversation lives inside it, so a dropped socket
 * silently wipes JARVIS's memory of the exchange while the transcript on screen
 * still shows it. That is why the reconnect below is loud rather than
 * invisible: `watchConnection` exists so the HUD can say so.
 */

/** Anything the bridge sends. Deliberately loose — a frame from a future
 *  bridge build should be ignored, not crash the turn. */
type Frame = {
  type?: string
  delta?: string
  name?: string
  text?: string
  message?: string
  panel?: Panel
  blade?: Blade
  op?: string
  args?: unknown
  id?: string
  ask?: string
  reason?: string
  mode?: string
  seconds?: number
  when?: string
  servers?: Array<string | { name?: string }>
}

/** Every question gets an id so its answer can be told from anyone else's. */
let askSeq = 0

let socket: WebSocket | null = null
let connecting: Promise<WebSocket> | null = null

/** Server names reported by the bridge, for the HUD readout. */
let servers: string[] = []
export const bridgeServers = () => servers

/** The list arrives twice — once from config, once with live status — so the
 *  HUD subscribes rather than reading it a single time at boot. */
let onServers: ((s: string[]) => void) | null = null
export function watchServers(fn: (s: string[]) => void) {
  onServers = fn
}

/** Panels arrive out of band — they're pushed while a turn is in flight,
 *  not returned by it. */
let onPanel: ((panel: Panel) => void) | null = null
export function watchPanels(fn: (panel: Panel) => void) {
  onPanel = fn
}

/**
 * The one request the bridge makes of us rather than the other way round.
 *
 * Everything else on this socket is pushed at the browser and needs no answer.
 * A camera frame has to travel back, so this handler is registered by the app
 * and its result is returned against the request's id.
 */
export type CaptureRequest = {
  /** 'look' for a single frame, 'watch' for a grid over time. */
  mode: 'look' | 'watch'
  reason: string
  seconds: number
  /** 'now' records forward; 'past' reads the rolling buffer. */
  when: 'now' | 'past'
}
export type CaptureResult = { data?: string; mimeType?: string; error?: string }

let onCapture: ((req: CaptureRequest) => Promise<CaptureResult>) | null = null
export function watchCapture(fn: (req: CaptureRequest) => Promise<CaptureResult>) {
  onCapture = fn
}

/** Other requests the bridge makes of us by name (voice-analyze, voice-set):
 *  answered against the request's id, like a camera frame. */
type RequestHandler = (msg: Record<string, unknown>) => Promise<Record<string, unknown>>
const requestHandlers = new Map<string, RequestHandler>()
export function handleRequest(kind: string, fn: RequestHandler) {
  requestHandlers.set(kind, fn)
}

/** Blades arrive the same way panels do — pushed mid-turn, so the article is
 *  already open as he starts the sentence about it. */
let onBlade: ((blade: Blade) => void) | null = null
export function watchBlades(fn: (blade: Blade) => void) {
  onBlade = fn
}

/** Commands that redress the interface — theme, reactor, orbits, effects. Same
 *  out-of-band route as panels: JARVIS issues them while he is still mid-answer
 *  so the change is on screen as he says it, which means they cannot ride back
 *  on the turn's result. The op/args pair stays untyped here on purpose — this
 *  module is a transport, and the store is where the shape is decided. */
let onUi: ((op: string, args: any) => void) | null = null
export function watchUi(fn: (op: string, args: any) => void) {
  onUi = fn
}

/** Things JARVIS says unprompted — a reminder or timer falling due. */
let onAnnounce: ((text: string) => void) | null = null
export function watchAnnounce(fn: (text: string) => void) {
  onAnnounce = fn
}

/** "Hey Jarvis" heard by the background wake listener, relayed by the bridge. */
let onRemoteWake: (() => void) | null = null
export function watchRemoteWake(fn: () => void) {
  onRemoteWake = fn
}

/** A request typed into the onscreen popup. */
let onPopupAsk: ((text: string) => void) | null = null
export function watchPopupAsk(fn: (text: string) => void) {
  onPopupAsk = fn
}

/** Circle to Search: the path of the cropped image the user circled. */
let onCircle: ((path: string) => void) | null = null
export function watchCircle(fn: (path: string) => void) {
  onCircle = fn
}

/**
 * Offline, the background listener hears the command itself; first it asks
 * the window to greet ("Yes, sir?", with the wake sound) just as online.
 * Resolve once the greeting has been spoken: the bridge tells the listener,
 * which only then starts listening (so it does not hear the greeting).
 */
let onGreet: (() => Promise<void>) | null = null
export function watchGreet(fn: () => Promise<void>) {
  onGreet = fn
}

/** The popup's mic button was tapped. */
let onMic: (() => void) | null = null
export function watchMic(fn: () => void) {
  onMic = fn
}

/** Microphone muted or unmuted from the popup (also sent on every connect). */
let onMute: ((on: boolean) => void) | null = null
export function watchMute(fn: (on: boolean) => void) {
  onMute = fn
}

/** Tell the bridge the window's phase, which the onscreen popup displays. */
export function reportPhase(phase: string) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'phase', phase }))
}

/** Live transcript while the user is still speaking, for the onscreen popup. */
export function reportPartial(text: string) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'partial', text }))
}

/**
 * Connection state, for the UI.
 *
 *   'open'        — first connection of the page.
 *   'lost'        — the socket died. The agent session died with it, so
 *                   everything said so far is gone as far as JARVIS knows.
 *   'reconnected' — we're back, on a fresh session with no memory of the above.
 */
export type ConnectionState = 'open' | 'lost' | 'reconnected'
let onConnection: ((state: ConnectionState) => void) | null = null
export function watchConnection(fn: (state: ConnectionState) => void) {
  onConnection = fn
}

export function isConnected(): boolean {
  return socket?.readyState === WebSocket.OPEN
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** Resolved by the socket-level dispatcher on the first `ready` of the current
 *  connection. Re-armed per connection so a reconnect re-announces. */
let firstReady = deferred()

let everConnected = false

/** Backoff for the automatic re-dial. It gives up after the last delay rather
 *  than retrying forever — a bridge that has been down for half a minute is
 *  usually one you stopped on purpose, and the next ask() re-dials anyway. */
/**
 * Reconnecting never gives up. It used to stop after six tries (about 24 s),
 * so a brain that took longer to come back — a slow restart, a busy PC — left
 * the window on "Reconnecting…" for good. Now: quick tries first, then every
 * 3 s for as long as it takes; and at once when the page is shown again or
 * the network returns.
 */
const RECONNECT_DELAYS = [500, 1000, 2000, 3000]
let attempt = 0
let reconnectTimer = 0

function scheduleReconnect() {
  const delay = RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)]
  attempt += 1
  clearTimeout(reconnectTimer)
  reconnectTimer = window.setTimeout(() => {
    void connect().catch(() => {
      // A failed dial does not fire the "lost" path again; keep going.
      if (!socket) scheduleReconnect()
    })
  }, delay)
}

if (typeof window !== 'undefined') {
  const nudge = () => {
    if (!socket && everConnected && document.visibilityState === 'visible') {
      attempt = 0
      scheduleReconnect()
    }
  }
  window.addEventListener('online', nudge)
  document.addEventListener('visibilitychange', nudge)
}

/**
 * One message listener per socket, owning everything that isn't part of a
 * turn. It used to live inside warmBridge, bound to that one socket: after any
 * reconnect the SYSTEM rail froze for the life of the page, and every extra
 * warmBridge() call leaked another listener onto the same socket.
 */
function dispatch(ws: WebSocket) {
  ws.addEventListener('message', (e: MessageEvent) => {
    let msg: Frame
    try {
      msg = JSON.parse(e.data as string)
    } catch {
      return
    }

    if (msg.type === 'ready') {
      // The bridge announces immediately on connect from Claude Code's config,
      // then again with live status once the agent initialises. Keep listening
      // so the later, more accurate list wins.
      servers = (msg.servers ?? [])
        .map((s) => (typeof s === 'string' ? s : (s.name ?? '')))
        .filter(Boolean)
      onServers?.(servers)
      // Offline brain: speak with a voice installed on the PC.
      const brain = (msg as unknown as { brain?: string }).brain
      if (brain) setOfflineVoice(brain !== 'cloud')
      firstReady.resolve()
    } else if (msg.type === 'panel' && msg.panel) {
      onPanel?.(msg.panel)
    } else if (msg.type === 'blade' && msg.blade) {
      onBlade?.(msg.blade)
    } else if (requestHandlers.has(msg.type as string) && (msg as { id?: unknown }).id) {
      const raw = msg as unknown as Record<string, unknown>
      const id = String(raw.id)
      const fn = requestHandlers.get(msg.type as string)!
      // Always answers, so the bridge never holds a turn open waiting.
      fn(raw)
        .catch((err: Error) => ({ error: err?.message ?? String(err) }))
        .then((payload) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'reply', id, ...payload }))
        })
    } else if (msg.type === 'capture' && msg.id) {
      const id = msg.id
      const reply = (payload: Record<string, unknown>) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'reply', id, ...payload }))
        }
      }
      if (!onCapture) {
        reply({ error: 'The interface has no camera handler.' })
      } else {
        // Always answers, even on failure: the bridge is holding a turn open
        // waiting for this, and a rejection that never arrives is a turn that
        // hangs until the idle timer notices.
        onCapture({
          mode: msg.mode === 'watch' ? 'watch' : 'look',
          reason: msg.reason ?? '',
          seconds: Math.max(2, Math.min(15, Number(msg.seconds) || 6)),
          when: msg.when === 'past' ? 'past' : 'now',
        })
          .then(reply)
          .catch((err) => reply({ error: String(err?.message ?? err) }))
      }
    } else if (msg.type === 'ui' && msg.op) {
      // A `ui` frame with no args is normal — reset and clear take none — so an
      // absent args object is an empty one, not a reason to drop the command.
      onUi?.(msg.op, (msg.args ?? {}) as Record<string, unknown>)
    } else if ((msg.type as string) === 'reload') {
      // A sign-in saved a key: reload so the new AI is in use straight away.
      // The key stays for this tab (sessionStorage), so nothing is asked again.
      window.location.reload()
    } else if ((msg.type as string) === 'wake') {
      onRemoteWake?.()
    } else if ((msg.type as string) === 'mic') {
      onMic?.()
    } else if ((msg.type as string) === 'greet') {
      const id = String((msg as unknown as { id?: unknown }).id ?? '')
      const done = () => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'greet-done', id }))
      }
      if (onGreet) onGreet().then(done, done)
      else done()
    } else if ((msg.type as string) === 'mute') {
      onMute?.(Boolean((msg as unknown as { on?: unknown }).on))
    } else if ((msg.type as string) === 'popup-ask') {
      const text = String((msg as unknown as { text?: unknown }).text ?? '').trim()
      if (text) onPopupAsk?.(text)
    } else if ((msg.type as string) === 'circle') {
      const path = String((msg as unknown as { path?: unknown }).path ?? '').trim()
      if (path) onCircle?.(path)
    } else if (msg.type === 'announce') {
      const text = String((msg as unknown as { text?: unknown }).text ?? '').trim()
      if (text) onAnnounce?.(text)
    }
  })
}

function connect(): Promise<WebSocket> {
  if (socket?.readyState === WebSocket.OPEN) return Promise.resolve(socket)
  if (connecting) return connecting

  firstReady = deferred()

  // The socket URL carries the local key, fetched first. A failure here clears
  // `connecting` so the next attempt starts fresh (scheduleReconnect retries).
  connecting = Promise.resolve().then(bridgeSocketUrl).then((url) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url)
    let settled = false

    /**
     * Every terminal path runs through here, and clearing `connecting` is the
     * whole point. The timeout used to reject without clearing it, which
     * bricked the client: the fast path above hands that same dead promise to
     * every later caller, so one slow start cost you a page reload.
     */
    const settle = (err: Error | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      connecting = null
      if (err) reject(err)
      else resolve(ws)
    }

    const timer = setTimeout(() => {
      ws.close()
      settle(new Error('Bridge not responding — is `npm run bridge` running?'))
    }, 6000)

    ws.onopen = () => {
      socket = ws
      attempt = 0
      dispatch(ws)
      settle(null)
      // The chat the window is in: its agent starts now, not on its first question.
      if (warmed !== 'main') ws.send(JSON.stringify({ type: 'warm', session: warmed }))
      onConnection?.(everConnected ? 'reconnected' : 'open')
      everConnected = true
    }
    ws.onerror = () => {
      /**
       * The browser will not tell us why.
       *
       * A refused handshake and a rejected Origin arrive here identically — no
       * status, no reason, just `error` — and the two have completely different
       * fixes. The old message named only one of them, and confidently: it said
       * to start the bridge. When the real cause was the page being served on a
       * port outside the range the bridge trusts, that advice sent everyone to
       * inspect a process that was running perfectly the whole time.
       *
       * So say both, and put the actual port in front of them, since that is
       * the fact that distinguishes the two cases at a glance.
       */
      // Plain words first (it is read by the person, not a developer); the
      // port explanation only when the port is actually the likely cause.
      const port = Number(location.port || 80)
      const trusted = (port >= 5173 && port <= 5199) || (port >= 4173 && port <= 4199)
      settle(
        new Error(
          trusted
            ? "Morpha's background service isn't answering, so I couldn't do that. " +
                'It restarts by itself after a crash — ask again in a few seconds. ' +
                'If this keeps happening, close Morpha and start it again.'
            : `Cannot reach the bridge at ${BRIDGE_WS_URL}: this page is on port ` +
                `${location.port || '80'}, and the bridge only accepts localhost:5173-5199 ` +
                'and 4173-4199. Open Morpha from one of those ports.',
        ),
      )
    }
    ws.onclose = () => {
      // A close before open is just a failed dial; after open it's a lost
      // session, and the two want different handling.
      settle(new Error('The bridge closed the connection.'))
      if (socket === ws) {
        socket = null
        onConnection?.('lost')
        scheduleReconnect()
      }
    }
  })).catch((err: Error) => {
    connecting = null
    throw err
  })

  return connecting
}

/** Open the socket early so the first "Hey Jarvis" isn't waiting on a handshake. */
export async function warmBridge(): Promise<void> {
  await connect()
  // Don't block startup if the bridge never announces — the dispatcher fills
  // the rail in whenever the list does turn up.
  await Promise.race([
    firstReady.promise,
    new Promise<void>((resolve) => setTimeout(resolve, 2500)),
  ])
}

// ---------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------

/**
 * No frame of any kind for two minutes means the turn is never coming back.
 * Generous on purpose: a long agent run can sit silent through a slow tool,
 * and cutting a real answer off is worse than waiting. What this catches is
 * the case that used to hang forever — the bridge alive but the turn lost.
 */
const IDLE_TIMEOUT_MS = 120_000

/**
 * The turn in flight in each session, so a barge-in can settle it locally.
 * Sessions run side by side in the bridge (one agent each), so a new question
 * supersedes only the one in its own session.
 */
const inFlight = new Map<string, { finish: (fallback?: string) => void }>()

/** The session asked most recently: the one a bare cancel() (a barge-in) stops. */
let foreground = 'main'

/**
 * Start a session's agent in the bridge before its first question: the agent
 * and its tool servers took ~4.5 s to start, which every chat's first answer
 * waited through (later ones answer in ~1 s). Sent whenever the window
 * switches to a session, and again after a reconnect (a restarted bridge has
 * no agents). An idle agent costs no tokens.
 */
let warmed = 'main'
export function warmSession(session: string): void {
  warmed = session
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'warm', session }))
}

/** Close a session's agent in the bridge (its process and memory). */
export function endSession(session: string): void {
  inFlight.get(session)?.finish()
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'end-session', session }))
}

export async function ask(
  prompt: string,
  handlers: AskHandlers,
  session = 'main',
): Promise<{ text: string; tools: string[] }> {
  foreground = session
  const pending = inFlight.get(session) ?? null
  /**
   * A new question supersedes the one in flight.
   *
   * Two concurrent turns genuinely would corrupt each other — both listeners
   * see every delta, and the first 'done' resolves both with the other's text —
   * but refusing the new one was the wrong way to prevent that. It surfaced as
   * "JARVIS is already answering", which is a sentence about this module's
   * bookkeeping rather than about anything the user did, and it contradicts the
   * premise the whole app is built on: say something and it becomes the turn.
   *
   * It fired far more than it looked like it should, because the only thing
   * that cleared the slot was a barge-in — and a barge-in only fires in guard
   * mode. A transcript can arrive well after the speech that produced it: the
   * segment queue means several can be waiting, and their onsets happened while
   * the machine was still listening, when nothing interrupts. So the second
   * utterance of a normal sentence could land on a turn that was already
   * running and simply be refused.
   *
   * Cancelling settles the old promise synchronously, so by the time the code
   * below claims the slot there is nothing left to collide with. The abandoned
   * turn's caller sees its own `stale()` check and stands down quietly.
   */
  if (pending) cancel(session)

  // Claim the slot in this same tick. connect() below awaits, and two calls
  // made before it settles would otherwise both sail past the check above.
  let cancelledWhileDialling = false
  const dialling = {
    finish: () => {
      cancelledWhileDialling = true
    },
  }
  inFlight.set(session, dialling)
  const release = (mine: unknown) => {
    if (inFlight.get(session) === mine) inFlight.delete(session)
  }

  let ws: WebSocket
  try {
    ws = await connect()
  } catch (err) {
    release(dialling)
    throw err
  }

  // Barged in on before the socket was even up. Nothing was ever asked.
  if (cancelledWhileDialling) {
    release(dialling)
    return { text: '', tools: [] }
  }

  const id = `a${++askSeq}`
  const tools: string[] = []
  let text = ''

  return new Promise((resolve, reject) => {
    let done = false
    let timer = 0

    const cleanup = () => {
      done = true
      release(slot)
      clearTimeout(timer)
      ws.removeEventListener('message', onMessage)
      ws.removeEventListener('close', onClose)
      ws.removeEventListener('error', onError)
    }

    const finish = (fallback = '') => {
      if (done) return
      cleanup()
      // Prefer the streamed text; fall back to the final result if this build
      // didn't emit deltas.
      resolve({ text: (text || fallback).trim(), tools })
    }

    const fail = (err: Error) => {
      if (done) return
      cleanup()
      reject(err)
    }

    const arm = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        fail(new Error('The bridge went quiet — that turn was lost, sir.'))
      }, IDLE_TIMEOUT_MS)
    }

    const onMessage = (e: MessageEvent) => {
      // Any frame at all is proof of life, including ones this turn ignores.
      arm()

      let msg: Frame
      try {
        msg = JSON.parse(e.data as string)
      } catch {
        // A frame we can't read is not a reason to abandon the turn. It used
        // to be: the parse threw inside the listener, nothing settled the
        // promise, and App's `busy` flag stayed true for the life of the page.
        return
      }

      /**
       * Somebody else's answer.
       *
       * A superseded turn keeps streaming for a moment after it is abandoned,
       * and this listener is attached to the socket rather than to a turn — so
       * without this check the tail of the old answer is read as the beginning
       * of the new one. Measured before it existed: ask for ALPHA, barge in,
       * ask for BRAVO, and BRAVO's answer came back as "ALPHA".
       */
      if (msg.ask && msg.ask !== id) return

      try {
        switch (msg.type) {
          case 'text':
            text += msg.delta ?? ''
            handlers.onText(msg.delta ?? '')
            break

          case 'tool':
            if (!msg.name) break
            tools.push(msg.name)
            handlers.onTool(prettyToolName(msg.name))
            break

          case 'done':
            finish(msg.text ?? '')
            break

          case 'error':
            fail(new Error(msg.message ?? 'The bridge reported an error.'))
            break
        }
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
      }
    }

    const onClose = () => {
      fail(new Error('The bridge disconnected mid-answer — that session is gone.'))
    }
    const onError = () => {
      fail(new Error('The connection to the bridge failed.'))
    }

    const slot = { finish }
    inFlight.set(session, slot)
    ws.addEventListener('message', onMessage)
    ws.addEventListener('close', onClose)
    ws.addEventListener('error', onError)
    arm()

    try {
      ws.send(JSON.stringify({ type: 'ask', text: prompt, id, session }))
    } catch (err) {
      // The socket can go into CLOSING between connect() resolving and here.
      fail(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

/**
 * Cut JARVIS off mid-answer.
 *
 * Tells the bridge to stop, then settles the in-flight turn here rather than
 * waiting for a 'done' that a barge-in may never produce. Whatever he had
 * already said is returned, so the caller's await always comes back and the
 * transcript keeps the half-sentence the user actually heard.
 */
export function cancel(session = foreground): void {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'interrupt', session }))
  }
  inFlight.get(session)?.finish()
}

/** The older name for `cancel()`. */
export function interrupt(): void {
  cancel()
}

/** `mcp__higgsfield__generate_image` -> `higgsfield · generate image` */
function prettyToolName(raw: string): string {
  if (!raw.startsWith('mcp__')) return raw
  const [, server, ...rest] = raw.split('__')
  // The server key stays (permissions use it); what is shown says Morpha.
  const shown = server.replace(/^jarvis_?/i, 'morpha ').trim().replace(/_/g, ' ')
  return `${shown} · ${rest.join(' ').replace(/_/g, ' ')}`
}
