// The MCP servers the person added: where they are kept, and reading one's tool list. None is set up until the person adds one.
import { listMcpTools, mcpAddressProblem, type McpTool } from '@buildaharness/runtime'
import type { ExternalServer } from '@buildaharness/aielia'
import { newId } from '@buildaharness/runtime'
import { keyStorage } from './shared-ui/key-lock'

export const TOOL_SERVERS_KEY = 'aielia.tool-servers'

/** Tokens sit in one field the key lock covers (`authToken`), apart from the rest. */
interface Kept {
  servers: Omit<ExternalServer, 'token'>[]
  authToken?: string
}

export function loadToolServers(): ExternalServer[] {
  try {
    const kept = JSON.parse(keyStorage.getItem(TOOL_SERVERS_KEY) ?? '{}') as Partial<Kept>
    const tokens = JSON.parse(kept.authToken || '{}') as Record<string, string>
    return (kept.servers ?? []).map((s) => ({ ...s, ...(tokens[s.id] ? { token: tokens[s.id] } : {}) }))
  } catch {
    return []
  }
}

export function saveToolServers(servers: readonly ExternalServer[]): void {
  const tokens = Object.fromEntries(servers.filter((s) => s.token).map((s) => [s.id, s.token!]))
  const kept: Kept = { servers: servers.map(({ token: _token, ...rest }) => rest), ...(Object.keys(tokens).length ? { authToken: JSON.stringify(tokens) } : {}) }
  keyStorage.setItem(TOOL_SERVERS_KEY, JSON.stringify(kept))
}

const definition = (t: McpTool): string => JSON.stringify([t.name, t.description, t.inputSchema])

/** Reads the server's tools now. "Run without asking" stays only on a tool whose definition is the one the person allowed. */
export async function readServer(server: ExternalServer, fetchImpl?: typeof fetch): Promise<ExternalServer> {
  const tools = await listMcpTools(server, { fetch: fetchImpl })
  const allowed = new Set(server.tools.filter((t) => t.auto).map(definition))
  return { ...server, tools: tools.map((t) => ({ ...t, ...(allowed.has(definition(t)) ? { auto: true } : {}) })) }
}

export async function addServer(input: { name: string; url: string; token: string }, fetchImpl?: typeof fetch): Promise<ExternalServer> {
  const url = input.url.trim()
  const problem = mcpAddressProblem(url)
  if (problem) throw new Error(problem)
  const token = input.token.trim()
  return readServer({ id: newId(), name: input.name.trim().slice(0, 40) || new URL(url).host, url, ...(token ? { token } : {}), tools: [] }, fetchImpl)
}
