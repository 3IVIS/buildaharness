// The gateway in front of an MCP server over stdio. MCP's stdio transport is one JSON-RPC message per line. A message from the agent
// reaches the server only if it could be read here, and it is sent on as what was read, so the server cannot see something other than
// what was judged. A `tools/call` is put to the gateway first: when denied, the agent gets a tool error and the server never sees it.
// A batch, or a `tools/call` without an id or a tool name, is refused: none can be judged and answered. What the server says goes back
// to the agent a whole line at a time, so an answer from here never lands inside one of the server's.
// It governs the tool calls that pass through it; nothing else about the agent or the server.
import type { Readable, Writable } from 'node:stream'
import { createInterface } from 'node:readline'
import type { Gateway } from './gateway.js'

interface RpcMessage {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: { name?: unknown; arguments?: unknown }
}

export interface McpProxyStreams {
  /** What the agent writes (its requests) and reads (the server's answers). */
  agentIn: Readable
  agentOut: Writable
  /** What the server reads (forwarded requests) and writes (its answers). */
  serverIn: Writable
  serverOut: Readable
}

/** Runs until the agent's input ends. Resolves with how many tool calls were put to the gateway. */
export function proxyMcp(streams: McpProxyStreams, gateway: Gateway, agent = 'mcp-client', note: (line: string) => void = () => undefined): Promise<number> {
  const { agentIn, agentOut, serverIn, serverOut } = streams
  let governed = 0
  const reply = (body: Record<string, unknown>): void => void agentOut.write(`${JSON.stringify({ jsonrpc: '2.0', ...body })}\n`)
  const refuse = (id: RpcMessage['id'], code: number, message: string): void => {
    note(`refused a message: ${message}`)
    if (id !== undefined) reply({ id, error: { code, message } })
  }
  createInterface({ input: serverOut, crlfDelay: Infinity }).on('line', (line) => void agentOut.write(`${line}\n`))
  // a server that has gone away must not take the proxy down with it
  serverIn.on('error', (e: Error) => note(`the server is no longer reading: ${e.message}`))

  return new Promise((resolve) => {
    // calls are decided one after another, so the person is asked one question at a time and the server sees the agent's order
    let queue: Promise<void> = Promise.resolve()
    const rl = createInterface({ input: agentIn, crlfDelay: Infinity })
    rl.on('line', (line) => {
      queue = queue.then(async () => {
        if (line.trim() === '') return
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          return refuse(null, -32700, 'not sent: the gateway could not read this message as JSON')
        }
        if (Array.isArray(parsed)) return refuse(null, -32600, 'not sent: the gateway does not take batches; send one message at a time')
        const message = parsed as RpcMessage | null
        if (message?.method === 'tools/call') {
          if (message.id === undefined || typeof message.params?.name !== 'string') return refuse(message.id, -32600, 'not sent: a tool call needs an id and a tool name')
          governed++
          const decision = await gateway.call({ agent, tool: message.params.name, input: message.params.arguments })
          if (decision.decision === 'deny') {
            return reply({ id: message.id, result: { isError: true, content: [{ type: 'text', text: `Not run: the gateway denied this tool call (${decision.reason}).` }] } })
          }
        }
        serverIn.write(`${JSON.stringify(parsed)}\n`)
      }).catch((e: unknown) => note(`a message was not sent: ${e instanceof Error ? e.message : String(e)}`))
    })
    rl.on('close', () => {
      void queue.then(() => {
        serverIn.end()
        resolve(governed)
      })
    })
  })
}
