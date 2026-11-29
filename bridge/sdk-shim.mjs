/**
 * Local replacements for the two helpers the tool modules used from the Claude
 * Agent SDK. They only collect the tool definitions (name, description, zod
 * shape, handler); the free engine (engine-free.mjs) turns them into tools.
 * Nothing here talks to Claude.
 */

/** One tool: its name, what it does, its input shape (zod) and its handler. */
export function tool(name, description, inputSchema, handler, extras = {}) {
  return { name, description, inputSchema, handler, ...extras }
}

/** A group of tools, served under one name. */
export function createSdkMcpServer({ name, version, instructions, alwaysLoad, tools = [] }) {
  return { type: 'sdk', name, version, instructions, alwaysLoad, tools }
}
