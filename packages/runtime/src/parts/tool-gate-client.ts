/**
 * The tool server's side of the tool-proposal gate: asks the parent process, over one persistent connection, whether a read-only
 * call may run, reports what it returned, and asks the parent to run a network tool itself. Wire protocol: newline-delimited JSON,
 * one request answered by one line, never two in flight on the connection. It FAILS OPEN: no port, a connection error, a dead
 * peer (the timeout), an unparseable answer all resolve to the fail value (`allow`; `{ handled: false }` for an execution), never
 * to a hang. The gate is defence in depth over the real boundaries (workspace sandbox, address guard, staging), not itself one.
 * The socket (`node:net`) is the host's: this file holds no Node import.
 */

/** What of a `net.Socket` the client uses. */
export interface GateSocket {
  destroyed: boolean
  connecting?: boolean
  write(data: string): unknown
  destroy(): unknown
  on(event: 'data' | 'error' | 'close', listener: (arg: never) => void): unknown
  once(event: 'connect', listener: () => void): unknown
  removeListener(event: 'data' | 'error', listener: (arg: never) => void): unknown
}

export interface ToolGatePorts {
  /** The parent's gate port, read at every call (undefined: no gate, everything is allowed). */
  port(): number | undefined
  /** Opens a loopback connection to the port. */
  connect(port: number): GateSocket
  /** Tools that FAIL CLOSED: with a gate configured but unanswerable they are denied, not allowed. */
  closedTools?: readonly string[]
  /** How long a gate decision may take. Default 3000. */
  gateTimeoutMs?: number
  /** How long a delegated fetch or search may take. Default 60000. */
  executeTimeoutMs?: number
  /** How much of a result is reported. Default 6000. */
  reportedResultChars?: number
}

export interface GateDecision {
  decision: 'allow' | 'deny' | string
  reason?: string
}

export interface ToolGateClient {
  /** May this read-only call run? `{ decision: 'allow' }` when the parent cannot be asked. */
  requestToolGate(tool: string, input: unknown): Promise<GateDecision>
  /** Tells the parent what a call returned. Best effort: never throws. */
  reportToolResult(tool: string, input: unknown, text: string, ok?: boolean, notFound?: boolean): Promise<void>
  /** The text the parent produced by running the tool, or undefined when it declined or is unreachable; throws the parent's error message. */
  requestToolExecution(tool: string, input: unknown): Promise<string | undefined>
}

interface RoundTripOptions {
  timeoutMs?: number
  failValue?: unknown
}

export function createToolGateClient(ports: ToolGatePorts): ToolGateClient {
  const gateTimeoutMs = ports.gateTimeoutMs ?? 3000
  const executeTimeoutMs = ports.executeTimeoutMs ?? 60000
  const reportedChars = ports.reportedResultChars ?? 6000
  let socket: GateSocket | null = null
  let socketPort: number | null = null
  // The protocol has no request id, so the answer can only be paired by order: one round trip at a time.
  let chain: Promise<unknown> = Promise.resolve()

  function getSocket(port: number): GateSocket {
    if (socket && socketPort === port && !socket.destroyed) return socket
    if (socket) socket.destroy()
    socketPort = port
    const s = ports.connect(port)
    // Swallows an error between calls so it cannot crash the process; a request in flight handles its own.
    s.on('error', () => {})
    s.on('close', () => {
      if (socket === s) socket = null
    })
    socket = s
    return s
  }

  function doRoundTrip(port: number, payload: unknown, options?: RoundTripOptions): Promise<unknown> {
    const failValue = options?.failValue ?? { decision: 'allow' }
    const timeoutMs = options?.timeoutMs ?? gateTimeoutMs
    return new Promise((resolve) => {
      let s: GateSocket
      try {
        s = getSocket(port)
      } catch {
        resolve(failValue)
        return
      }
      let buffer = ''
      let settled = false
      const finish = (value: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        s.removeListener('data', onData)
        s.removeListener('error', onError)
        resolve(value)
      }
      const onData = (chunk: { toString(encoding?: string): string }) => {
        buffer += chunk.toString('utf-8')
        const newline = buffer.indexOf('\n')
        if (newline === -1) return
        try {
          finish(JSON.parse(buffer.slice(0, newline)))
        } catch {
          finish(failValue)
        }
      }
      const onError = () => {
        socket = null // the next call gets a fresh connection
        finish(failValue)
      }
      // Silence, not an event, is how a dead peer shows: evict the socket and fail open.
      const timer = setTimeout(() => {
        if (socket === s) socket = null
        s.destroy()
        finish(failValue)
      }, timeoutMs)
      ;(timer as { unref?: () => void }).unref?.()
      s.on('data', onData as (arg: never) => void)
      s.on('error', onError)
      const send = () => s.write(`${JSON.stringify(payload)}\n`)
      if (s.connecting) s.once('connect', send)
      else send()
    })
  }

  function roundTrip(payload: unknown, options?: RoundTripOptions): Promise<unknown> {
    const port = ports.port()
    if (!port) return Promise.resolve(options?.failValue ?? { decision: 'allow' })
    const result = chain.then(() => doRoundTrip(port, payload, options))
    // However this one ends, the chain advances: a rejection would wedge every call behind it.
    chain = result.then(() => undefined, () => undefined)
    return result
  }

  return {
    requestToolGate: (tool, input) => roundTrip(
      { tool, input },
      // With no port there is no parent to ask, and everything is allowed as before.
      ports.port() && ports.closedTools?.includes(tool) ? { failValue: { decision: 'deny', reason: 'The request could not be checked, so it was not sent.' } } : undefined,
    ) as Promise<GateDecision>,
    async reportToolResult(tool, input, text, ok = true, notFound = false) {
      // `ok` and `notFound` ride on the wire only when set, so a success report is unchanged on the wire.
      await roundTrip({
        kind: 'result', tool, input, text: String(text).slice(0, reportedChars),
        ...(ok === false ? { ok: false } : {}),
        ...(notFound === true ? { notFound: true } : {}),
      })
    },
    async requestToolExecution(tool, input) {
      const reply = (await roundTrip({ kind: 'execute', tool, input }, { timeoutMs: executeTimeoutMs, failValue: { handled: false } })) as
        | { handled?: boolean; error?: unknown; text?: unknown }
        | undefined
      if (reply && reply.handled === true) {
        if (typeof reply.error === 'string') throw new Error(reply.error)
        if (typeof reply.text === 'string') return reply.text
      }
      return undefined
    },
  }
}
