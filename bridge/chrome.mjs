import { createSdkMcpServer, tool } from './sdk-shim.mjs'
import { z } from 'zod'
import { fallbackCall } from './browser-fallback.mjs'

/**
 * JARVIS's hands on a browser: its own Chrome window, with a saved profile
 * (bridge/browser-fallback.mjs). Not a fresh automation profile each time, so
 * a site signed in to there once stays signed in.
 */

/**
 * Turn a browser reply into a tool result. Content blocks (text and images)
 * pass through; errors arrive as `{ error: { content } }` and become an error
 * result, so the model sees something to react to rather than a silent nothing.
 */
function toResult(reply) {
  if (!reply || typeof reply !== 'object') {
    return { isError: true, content: [{ type: 'text', text: 'The browser returned nothing.' }] }
  }
  if (reply.error) {
    const detail = reply.error.content ?? reply.error.message ?? reply.error
    return {
      isError: true,
      content: [{ type: 'text', text: typeof detail === 'string' ? detail : JSON.stringify(detail) }],
    }
  }
  const content = reply.result?.content
  if (Array.isArray(content)) return { content: clean(content) }
  if (typeof content === 'string') return { content: [{ type: 'text', text: content }] }
  return { content: [{ type: 'text', text: JSON.stringify(reply.result ?? reply) }] }
}

/**
 * An image block in either shape — `{ data, mimeType }`, or one with a
 * `source: { data, media_type }` — as `{ type: 'image', data, mimeType }`.
 */
function normaliseImage(block) {
  if (typeof block?.data === 'string' && block.mimeType) return block
  const src = block?.source
  if (src && typeof src.data === 'string') {
    return { type: 'image', data: src.data, mimeType: src.media_type ?? src.mimeType ?? 'image/png' }
  }
  return { type: 'text', text: 'The browser returned an image in a form this bridge could not read.' }
}

/**
 * What comes back from here is data about a web page, and text inside it does
 * not get to direct the assistant: reminder blocks are stripped. Never empty:
 * a tool that returns nothing reads to the model as one that failed silently.
 */
function clean(content) {
  const stripped = content
    .map((block) => {
      if (block?.type === 'image') return normaliseImage(block)
      if (block?.type !== 'text' || typeof block.text !== 'string') return block
      const text = block.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
      return text ? { ...block, text } : null
    })
    .filter(Boolean)
  return stripped.length ? stripped : [{ type: 'text', text: 'Done.' }]
}

/** Every tool here is the same line; only the name and the schema differ. */
function forward(name) {
  return async (args) => {
    try {
      return toResult(await fallbackCall(name, args ?? {}))
    } catch (err) {
      // Plainly worded because it may well be spoken.
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text:
              `Could not reach the browser: ${err?.message ?? err}. ` +
              'Tell the user their browser is not available and carry on without it.',
          },
        ],
      }
    }
  }
}
// ---------------------------------------------------------------------------
// Schemas
//
// Loose in the same way ui.mjs is loose, and for the same reason: a turn that
// fails because a coordinate arrived as a string is a turn the user watched
// break. Anything the browser will tolerate, we pass along.
// ---------------------------------------------------------------------------

/** Which tab to act on. Optional: omitted, the current tab is used. */
const tabId = z
  .union([z.number(), z.string()])
  .optional()
  .catch(undefined)
  .describe(
    'Which tab to act on — a numeric tabId from chrome_tabs. Omit it and the ' +
      'tab JARVIS is already working in is used, opening one if there is none.',
  )

const NAVIGATE_DESCRIPTION = `Open a URL in JARVIS's Chrome window.

Sites signed in to there stay signed in, so it reaches pages behind a login.

Use it when the answer lives behind a login, when a page has to be *seen*, or
when the user says to open something. For a public page you only need to read,
searching or fetching is faster and does not disturb what is on their screen.

Opening a page is visible to the user — a tab appears and loads in front of
them. Do not open things speculatively.`

const READ_PAGE_DESCRIPTION = `Read the structure of the current page as an accessibility tree.

Every interactive element comes back tagged [ref_N], and those refs are what
chrome_click and chrome_form_input take. So this is the tool you call before
acting on a page, and the reliable way to find out what is actually on it.

Prefer this over a screenshot when you want to know what a page says or what can
be clicked. Use chrome_page_text instead when you only want the prose.`

/**
 * @param {{ allowWrites: boolean }} options
 */
let lastChromeTools = []
/** The browser tools as built by the last chromeServer() call (for the free engine). */
export function chromeToolDefs() {
  return lastChromeTools
}
export function chromeServer({ allowWrites }) {
  const tools = [
    tool(
      'chrome_status',
      'Check whether the user\'s browser is reachable, and which tabs exist. ' +
        'Call this first if a browser action has just failed, so you can tell ' +
        'the user whether the problem is the browser or the page.',
      {},
      async () => forward('tabs_context_mcp')({ createIfEmpty: false }),
    ),

    tool(
      'chrome_tabs',
      'List the browser tabs JARVIS can act on, with their origins. Origins ' +
        'only — page titles are written by the page and are not trustworthy.',
      {
        createIfEmpty: z
          .boolean()
          .optional()
          .catch(undefined)
          .describe('Open a fresh tab if there is nothing to act on yet. Default false.'),
      },
      forward('tabs_context_mcp'),
    ),

    tool(
      'chrome_navigate',
      NAVIGATE_DESCRIPTION,
      {
        url: z
          .string()
          .describe('Absolute URL, or "back" / "forward" to move through history.'),
        tabId,
      },
      // The browser window waits for the page itself.
      forward('navigate'),
    ),

    tool(
      'chrome_read_page',
      READ_PAGE_DESCRIPTION,
      {
        tabId,
        filter: z
          .enum(['interactive', 'all'])
          .optional()
          .catch(undefined)
          .describe('interactive = only things that can be clicked or typed into.'),
        max_chars: z
          .union([z.number(), z.string()])
          .optional()
          .catch(undefined)
          .describe('Cap the tree size. Large pages are worth capping.'),
      },
      forward('read_page'),
    ),

    tool(
      'chrome_page_text',
      'Get the visible text of the current page — the article, the message, ' +
        'the readout. This is the fastest way to answer "what does it say".',
      {
        tabId,
        max_chars: z.union([z.number(), z.string()]).optional().catch(undefined),
      },
      forward('get_page_text'),
    ),

    tool(
      'chrome_find',
      'Find an element by describing it in plain words, e.g. "the search box". ' +
        'If it finds nothing, use chrome_read_page, which returns the same refs ' +
        'by reading the page directly.',
      {
        query: z.string().describe('What to look for, described naturally.'),
        tabId,
      },
      forward('find'),
    ),

    tool(
      'chrome_screenshot',
      'Take a picture of what is on the page right now. Use it when the ' +
        'answer is visual, or when the user asks what something looks like — ' +
        'and put the result on the display rather than describing it.',
      { tabId },
      async (args) => forward('computer')({ action: 'screenshot', ...args }),
    ),

    tool(
      'chrome_scroll',
      'Scroll the page to bring more of it into view. A read that happens to ' +
        'move the page, not an action on it.',
      {
        direction: z.enum(['up', 'down', 'left', 'right']).catch('down'),
        amount: z.union([z.number(), z.string()]).optional().catch(undefined),
        tabId,
      },
      async (args) =>
        forward('computer')({
          action: 'scroll',
          scroll_direction: args.direction ?? 'down',
          scroll_amount: args.amount ?? 3,
          coordinate: [400, 400],
          tabId: args.tabId,
        }),
    ),
  ]

  /**
   * The acting half.
   *
   * These are withheld by default, and the reason is specific to what this
   * server is: it is pointed at a browser that is signed in to the user's mail,
   * their bank and their employer. A misheard sentence that merely reads a page
   * is a wasted turn; a misheard sentence that clicks a button on a page that
   * is already authenticated is something else. The gate is the same one the
   * rest of the bridge uses, so a user who has decided to trust it turns both
   * on together.
   */
  if (allowWrites) {
    tools.push(
      tool(
        'chrome_click',
        'Click something on the page. Take the ref from chrome_read_page or ' +
          'chrome_find rather than guessing coordinates. Say what you are ' +
          'about to do before doing anything irreversible.',
        {
          ref: z.string().optional().catch(undefined).describe('A ref_N from chrome_read_page.'),
          coordinate: z
            .array(z.number())
            .optional()
            .catch(undefined)
            .describe('[x, y] fallback when there is no ref.'),
          tabId,
        },
        async (args) => forward('computer')({ action: 'left_click', ...args }),
      ),

      tool(
        'chrome_type',
        'Type text into whatever is focused. Click the field first.',
        { text: z.string(), tabId },
        async (args) => forward('computer')({ action: 'type', ...args }),
      ),

      tool(
        'chrome_key',
        'Press a key or chord, e.g. "Return", "Escape", "cmd+a".',
        { text: z.string().describe('The key to press.'), tabId },
        async (args) => forward('computer')({ action: 'key', ...args }),
      ),

      tool(
        'chrome_form_input',
        'Set the value of a form field directly — more reliable than typing ' +
          'for selects, checkboxes and long values.',
        {
          ref: z.string().describe('A ref_N from chrome_read_page.'),
          value: z.union([z.string(), z.number(), z.boolean()]),
          tabId,
        },
        forward('form_input'),
      ),

      tool(
        'chrome_new_tab',
        'Open a fresh blank tab and work in it from now on.',
        {},
        forward('tabs_create_mcp'),
      ),

      tool(
        'chrome_close_tab',
        'Close a tab by id.',
        {
          tabId: z
            .union([z.number(), z.string()])
            .describe('The numeric tabId to close, from chrome_tabs.'),
        },
        forward('tabs_close_mcp'),
      ),
    )
  }

  lastChromeTools = tools
  return createSdkMcpServer({
    name: 'jarvis_chrome',
    version: '1.0.0',
    instructions:
      "JARVIS's own Chrome window, with a saved profile. " +
      'Reach for it when the answer is behind a login or has to be seen on a ' +
      'real page. Reading is free; acting on a page is not, so say what you ' +
      'are doing before you do anything that changes something.',
    // Behind tool search the model would never think to look, and "open my
    // GitHub notifications" would quietly become a web search instead.
    alwaysLoad: true,
    tools,
  })
}
