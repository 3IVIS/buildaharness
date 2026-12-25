/**
 * Part: a small client of an MCP server over Streamable HTTP: list its tools and call one. The server is not trusted: the address must be
 * https (or http on this machine), no redirect is followed, and a reply is bounded in size and time. Pure: fetch is injected.
 */

export interface McpServerAddress {
  url: string
  /** Sent as a bearer token to this server only. */
  token?: string
}

export interface McpTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** The server's own claim that the tool only reads. A claim, not a fact. */
  readOnlyHint?: boolean
}

export interface McpOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

export const MCP_PROTOCOL_VERSION = '2025-06-18'
const MAX_REPLY_CHARS = 1_000_000
const MAX_TOOL_PAGES = 10

/** Why `url` may not be used, or undefined when it may. */
export function mcpAddressProblem(url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'That is not a web address.'
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) return 'Use an https address (http only for a server on this computer).'
  if (parsed.username || parsed.password) return 'Put a token in the token box, not in the address.'
  return undefined
}

interface RpcReply {
  id?: unknown
  result?: unknown
  error?: { message?: string }
}

/** The reply to request `id` in a body that is either one JSON message or an event stream of them. */
function readReply(body: string, contentType: string, id: number): RpcReply | undefined {
  const messages = contentType.includes('text/event-stream')
    ? body.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')).filter(Boolean)
    : [body]
  for (const text of messages) {
    try {
      const parsed = JSON.parse(text) as RpcReply | RpcReply[]
      const found = (Array.isArray(parsed) ? parsed : [parsed]).find((m) => m.id === id)
      if (found) return found
    } catch { /* a message that is not JSON is not the reply */ }
  }
  return undefined
}

/** One session: initialize, then the requests made of it. */
async function connect(server: McpServerAddress, options: McpOptions): Promise<(method: string, params: Record<string, unknown>) => Promise<unknown>> {
  const problem = mcpAddressProblem(server.url)
  if (problem) throw new Error(problem)
  const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 30_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  let session: string | undefined
  let version: string | undefined
  let nextId = 1

  const post = async (message: Record<string, unknown>): Promise<Response> => {
    const response = await send(server.url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(server.token ? { Authorization: `Bearer ${server.token}` } : {}),
        ...(session ? { 'Mcp-Session-Id': session } : {}),
        ...(version ? { 'MCP-Protocol-Version': version } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
    })
    if (response.status >= 300) throw new Error(`The tool server answered HTTP ${response.status}.`)
    return response
  }

  const request = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    const id = nextId++
    const response = await post({ id, method, params })
    session = response.headers.get('mcp-session-id') ?? session
    const body = await response.text()
    if (body.length > MAX_REPLY_CHARS) throw new Error('The tool server sent more than can be taken.')
    const reply = readReply(body, response.headers.get('content-type') ?? '', id)
    if (!reply) throw new Error('The tool server did not answer as an MCP server does.')
    if (reply.error) throw new Error(`The tool server refused: ${String(reply.error.message ?? 'no reason given').slice(0, 300)}`)
    return reply.result
  }

  const started = (await request('initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'aielia', version: '1' } })) as { protocolVersion?: string } | undefined
  version = typeof started?.protocolVersion === 'string' ? started.protocolVersion : MCP_PROTOCOL_VERSION
  await post({ method: 'notifications/initialized' })
  return request
}

export async function listMcpTools(server: McpServerAddress, options: McpOptions = {}): Promise<McpTool[]> {
  const request = await connect(server, options)
  const tools: McpTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_TOOL_PAGES; page++) {
    const result = (await request('tools/list', cursor ? { cursor } : {})) as { tools?: unknown[]; nextCursor?: string } | undefined
    for (const raw of result?.tools ?? []) {
      const t = raw as { name?: unknown; description?: unknown; inputSchema?: unknown; annotations?: { readOnlyHint?: unknown } }
      if (typeof t.name !== 'string' || !t.name) continue
      tools.push({
        name: t.name,
        description: typeof t.description === 'string' ? t.description : '',
        inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? (t.inputSchema as Record<string, unknown>) : { type: 'object' },
        ...(t.annotations?.readOnlyHint === true ? { readOnlyHint: true } : {}),
      })
    }
    cursor = result?.nextCursor
    if (!cursor) break
  }
  return tools
}

/** The text a tool answered with; other kinds of content are named, not passed on. A tool that says it failed throws. */
export async function callMcpTool(server: McpServerAddress, name: string, input: Record<string, unknown>, options: McpOptions = {}): Promise<string> {
  const request = await connect(server, options)
  const result = (await request('tools/call', { name, arguments: input })) as { content?: { type?: string; text?: string }[]; isError?: boolean; structuredContent?: unknown } | undefined
  let text = (result?.content ?? []).map((c) => (c.type === 'text' && typeof c.text === 'string' ? c.text : `[${c.type ?? 'unknown'} content not shown]`)).join('\n')
  if (!text && result?.structuredContent !== undefined) text = JSON.stringify(result.structuredContent)
  if (result?.isError) throw new Error(`The tool failed: ${text.slice(0, 1000) || 'no reason given'}`)
  return text
}
