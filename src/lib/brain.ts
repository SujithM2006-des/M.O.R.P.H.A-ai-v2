import * as bridge from './bridge'
import type { AskHandlers } from './bridge'
import { useStore, type Blade, type Panel } from '../store'
import { cancelChat, chat, chatPick } from './puter'

export type { AskHandlers }
export type { ConnectionState } from './bridge'

/**
 * The brain. Automations (and anything spoken) go to the local bridge
 * (bridge/server.mjs), which answers with the local model and its tools.
 * A typed request in the chat view ("[Chat] …") goes to the chat model picked
 * above the chat (Claude, ChatGPT, Gemini … through Puter, src/lib/puter.ts),
 * with the session's earlier turns as its history — or to the bridge too when
 * the pick is "Morpha (local)".
 */
export async function ask(
  prompt: string,
  handlers: AskHandlers,
  session = 'main',
): Promise<{ text: string; tools: string[] }> {
  const family = chatPick()
  if (family !== 'morpha' && /^\[Chat\]\s/.test(prompt)) {
    const turns = useStore.getState().sessions.find((x) => x.id === session)?.turns ?? []
    // The question just asked is already the last turn on screen: not history.
    const past = turns.at(-1)?.role === 'user' ? turns.slice(0, -1) : turns
    const { text } = await chat(family, prompt.replace(/^\[Chat\]\s*/, ''), past, (d) => handlers.onText?.(d), session)
    return { text, tools: [] }
  }
  return bridge.ask(prompt, handlers, session)
}

/** The window is now in this session. */
export function warmSession(session: string): void {
  bridge.warmSession(session)
}

/** A session closed in the window: its reply in the bridge, if any, stops. */
export function endSession(session: string): void {
  bridge.endSession(session)
}

export async function warm(): Promise<void> {
  await bridge.warmBridge()
}

/** The bridge reports its server list on connect, so the HUD subscribes. */
export function watchServers(fn: (servers: string[]) => void): void {
  bridge.watchServers(fn)
}

/** HUD panels are pushed mid-turn by the `display` tool, not returned by ask(). */
export function watchPanels(fn: (panel: Panel) => void): void {
  bridge.watchPanels(fn)
}

/** Blades — the big surface — arrive the same way, from the `blade` tool. */
export function watchBlades(fn: (blade: Blade) => void): void {
  bridge.watchBlades(fn)
}

/** Redressing the interface — theme, reactor, orbiting objects, effects. */
export function watchUi(fn: (op: string, args: any) => void): void {
  bridge.watchUi(fn)
}

/** Reminders and timers falling due: spoken without being asked. */
export function watchAnnounce(fn: (text: string) => void): void {
  bridge.watchAnnounce(fn)
}

/** "Hey Jarvis" detected by the background wake listener. */
export function watchRemoteWake(fn: () => void): void {
  bridge.watchRemoteWake(fn)
}

/** Requests typed into the onscreen popup. */
export function watchPopupAsk(fn: (text: string) => void): void {
  bridge.watchPopupAsk(fn)
}

/** Circle to Search results (path of the cropped image). */
export function watchCircle(fn: (path: string) => void): void {
  bridge.watchCircle(fn)
}

/** Microphone mute from the popup. */
export function watchMute(fn: (on: boolean) => void): void {
  bridge.watchMute(fn)
}

/** The popup's mic button. */
export function watchMic(fn: () => void): void {
  bridge.watchMic(fn)
}

/** Offline: greet as online before the background listener hears the command. */
export function watchGreet(fn: () => Promise<void>): void {
  bridge.watchGreet(fn)
}

/** Answer a named request from the bridge (voice-analyze, voice-set). */
export function handleRequest(
  kind: string,
  fn: (msg: Record<string, unknown>) => Promise<Record<string, unknown>>,
): void {
  bridge.handleRequest(kind, fn)
}

/** The window's phase, shown on the onscreen popup. */
export function reportPhase(phase: string): void {
  bridge.reportPhase(phase)
}

/** The words as they are spoken, shown live on the onscreen popup. */
export function reportPartial(text: string): void {
  bridge.reportPartial(text)
}

/**
 * The one thing the bridge asks US for: a camera frame. The hardware is in the
 * browser and the tools are in the bridge, so this answers a request rather
 * than receiving a push.
 */
export function watchCapture(
  fn: (req: bridge.CaptureRequest) => Promise<bridge.CaptureResult>,
): void {
  bridge.watchCapture(fn)
}

/**
 * Barge-in. Stops the answer and settles whatever `ask()` call is
 * outstanding, so the caller's await always returns with the text so far.
 */
export function cancel(session?: string): void {
  bridge.cancel(session)
  cancelChat(session ?? useStore.getState().activeSession)
}

/** The older name for `cancel()`. */
export function interrupt(): void {
  cancel()
}

/** Whether the bridge is reachable right now. */
export function isConnected(): boolean {
  return bridge.isConnected()
}

/**
 * Connection state, for the UI. The socket is the conversation: a drop ends
 * the reply in progress while the transcript on screen still shows it.
 */
export function watchConnection(
  fn: (state: bridge.ConnectionState) => void,
): void {
  bridge.watchConnection(fn)
}

/** Labels for the HUD's SYSTEMS rail. */
export function connectedLabels(): string[] {
  return bridge.bridgeServers()
}
