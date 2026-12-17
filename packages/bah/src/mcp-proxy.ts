// The gateway in front of an MCP server over stdio. MCP's stdio transport is one JSON-RPC message per line. Messages from the agent
// go to the server unchanged, except a `tools/call`: that is put to the gateway first. When the gateway denies it, the agent gets a
// tool error saying so and the server never sees the call. Everything the server says goes back to the agent unchanged.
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
export function proxyMcp(streams: McpProxyStreams, gateway: Gateway, agent = 'mcp-client'): Promise<number> {
  const { agentIn, agentOut, serverIn, serverOut } = streams
  let governed = 0
  // the server's side goes back untouched
  serverOut.pipe(agentOut, { end: false })

  return new Promise((resolve) => {
    // calls are decided one after another, so the person is asked one question at a time and the server sees the agent's order
    let queue: Promise<void> = Promise.resolve()
    const rl = createInterface({ input: agentIn, crlfDelay: Infinity })
    rl.on('line', (line) => {
      queue = queue.then(async () => {
        let message: RpcMessage | undefined
        try {
          message = JSON.parse(line) as RpcMessage
        } catch {
          // not JSON: not ours to judge, and the server will say what it makes of it
        }
        if (message?.method === 'tools/call' && message.id !== undefined && typeof message.params?.name === 'string') {
          governed++
          const decision = await gateway.call({ agent, tool: message.params.name, input: message.params.arguments })
          if (decision.decision === 'deny') {
            agentOut.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: `Not run: the gateway denied this tool call (${decision.reason}).` }] } })}\n`)
            return
          }
        }
        serverIn.write(`${line}\n`)
      })
    })
    rl.on('close', () => {
      void queue.then(() => {
        serverIn.end()
        resolve(governed)
      })
    })
  })
}
