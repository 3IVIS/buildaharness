// `bah gateway`: starts the gateway on a local port, asks the person at this terminal for every call whose verdict is `ask`, appends
// every decision to an audit file, and runs until interrupted.
import { spawn } from 'node:child_process'
import { appendFileSync, createReadStream, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { createGateway, parsePolicy, type GatewayPolicy } from './gateway.js'
import { listenGateway, type RunningGateway } from './gateway-http.js'
import { proxyMcp } from './mcp-proxy.js'

export const GATEWAY_USAGE = `bah gateway --policy <policy.json> [--port <n>] [--audit <file.jsonl>] [--timeout <seconds>]

Starts a local gateway an existing agent asks before each tool call. It listens on 127.0.0.1 only and needs the bearer token it prints.
  POST /v1/tool-calls {agent, tool, input}   allow or deny (waits for you when the policy says "ask")
  POST /v1/usage {costUsd}                    adds to the spending total; every call is denied once the cap is reached
  GET  /v1/status                             the spending total, the cap and the counts
The policy file: {"default": "ask", "tools": {"read_file": "allow", "run_shell": "deny"}, "capUsd": 2}.
Optional: "callCostUsd": {"search": 0.01} adds that assumed cost for each allowed call of a tool (a tool call carries no cost, so it is your estimate) and a call that would pass capUsd is denied; "maxCalls": 20 allows at most that many calls.
It governs only the calls routed through it. An unanswered question is denied after --timeout seconds (default 120).`

export interface GatewayRun {
  running: RunningGateway
  policy: GatewayPolicy
}

/** Reads the arguments and starts the gateway. `prompt` asks the person a yes/no question; the default reads the terminal. */
export async function startGateway(
  argv: string[],
  options: { prompt?: (question: string) => Promise<boolean>; note?: (line: string) => void } = {},
): Promise<{ ok: true; run: GatewayRun } | { ok: false; message: string; code: number }> {
  let values
  try {
    values = parseArgs({ args: argv, options: { policy: { type: 'string' }, port: { type: 'string' }, audit: { type: 'string' }, timeout: { type: 'string' } }, strict: true }).values
  } catch (e) {
    return { ok: false, message: `${e instanceof Error ? e.message : String(e)}\n${GATEWAY_USAGE}`, code: 2 }
  }
  if (!values.policy) return { ok: false, message: GATEWAY_USAGE, code: 2 }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(values.policy, 'utf8'))
  } catch (e) {
    return { ok: false, message: `${values.policy} cannot be read as JSON: ${e instanceof Error ? e.message : String(e)}`, code: 1 }
  }
  const parsed = parsePolicy(raw)
  if (!parsed.ok) return { ok: false, message: `${values.policy}: ${parsed.message}`, code: 1 }
  const timeoutMs = Number(values.timeout ?? 120) * 1000
  const note = options.note ?? ((line: string) => void process.stdout.write(`${line}\n`))
  const prompt =
    options.prompt ??
    ((question: string) =>
      new Promise<boolean>((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout })
        const timer = setTimeout(() => (rl.close(), resolve(false)), timeoutMs)
        rl.question(`${question} [y/N] `, (answer) => (clearTimeout(timer), rl.close(), resolve(/^y(es)?$/i.test(answer.trim()))))
      }))
  const gateway = createGateway({
    policy: parsed.policy,
    ask: async (r) => ((await prompt(`${r.agent} wants to use ${r.tool}: ${r.summary}\nAllow it?`)) ? 'approve' : 'decline'),
    audit: (entry) => {
      note(`${entry.decision === 'allow' ? 'allowed' : 'denied '} ${entry.tool} (${entry.reason})`)
      if (values.audit) appendFileSync(values.audit, `${JSON.stringify(entry)}\n`)
    },
  })
  const running = await listenGateway(gateway, { port: values.port ? Number(values.port) : 0 })
  note(`Gateway listening on http://127.0.0.1:${running.port}`)
  note(`Bearer token: ${running.token}`)
  return { ok: true, run: { running, policy: parsed.policy } }
}

export const MCP_USAGE = `bah gateway mcp --policy <policy.json> [--audit <file.jsonl>] [--timeout <seconds>] -- <server command> [arguments]

Runs an MCP server (stdio) with the gateway in front of its tools: the agent talks to this command as if it were the server. A tool
call is decided by the policy; a denied call is answered to the agent as a tool error and never reaches the server. Questions are
asked on your terminal (/dev/tty), not on the MCP channel; with no terminal, a call the policy leaves to you is denied.
Notes go to stderr, because stdout is the MCP channel.`

/**
 * A yes/no question put to the person on their terminal (/dev/tty, not the MCP channel). Anything that goes wrong (no terminal, the
 * terminal closes, no answer in time) is a no: a question that cannot be asked must never allow the call, and must not stop the proxy.
 */
export function askOnTerminal(question: string, timeoutMs: number, terminal = '/dev/tty'): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    let cleanup = (): void => undefined
    const finish = (answer: boolean): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(answer)
    }
    try {
      const tty = createReadStream(terminal)
      const rl = createInterface({ input: tty, output: process.stderr })
      const timer = setTimeout(() => finish(false), timeoutMs)
      cleanup = () => {
        clearTimeout(timer)
        rl.close()
        tty.destroy()
      }
      // the stream's error is re-emitted by the interface: both must be handled, or the process dies
      tty.on('error', () => finish(false))
      rl.on('error', () => finish(false))
      rl.on('close', () => finish(false))
      rl.question(`${question} [y/N] `, (answer) => finish(/^y(es)?$/i.test(answer.trim())))
    } catch {
      finish(false)
    }
  })
}

/** Splits `bah gateway mcp` arguments at `--`: the gateway's own flags, then the server command. */
export function splitMcpArgs(argv: string[]): { own: string[]; server: string[] } {
  const at = argv.indexOf('--')
  return at < 0 ? { own: argv, server: [] } : { own: argv.slice(0, at), server: argv.slice(at + 1) }
}

/** Starts the server and proxies stdio through the gateway until the agent closes its input. */
export async function runMcpGateway(argv: string[], io: { stdin: NodeJS.ReadableStream; stdout: NodeJS.WritableStream; note: (line: string) => void }): Promise<number> {
  const { own, server } = splitMcpArgs(argv)
  if (server.length === 0) {
    io.note(MCP_USAGE)
    return 2
  }
  let values
  try {
    values = parseArgs({ args: own, options: { policy: { type: 'string' }, audit: { type: 'string' }, timeout: { type: 'string' } }, strict: true }).values
  } catch (e) {
    io.note(`${e instanceof Error ? e.message : String(e)}\n${MCP_USAGE}`)
    return 2
  }
  if (!values.policy) {
    io.note(MCP_USAGE)
    return 2
  }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(values.policy, 'utf8'))
  } catch (e) {
    io.note(`${values.policy} cannot be read as JSON: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
  const parsed = parsePolicy(raw)
  if (!parsed.ok) {
    io.note(`${values.policy}: ${parsed.message}`)
    return 1
  }
  const timeoutMs = Number(values.timeout ?? 120) * 1000
  const ask = (question: string): Promise<boolean> => askOnTerminal(question, timeoutMs)
  const gateway = createGateway({
    policy: parsed.policy,
    ask: async (r) => ((await ask(`${r.agent} wants to use ${r.tool}: ${r.summary}\nAllow it?`)) ? 'approve' : 'decline'),
    audit: (entry) => {
      io.note(`${entry.decision === 'allow' ? 'allowed' : 'denied '} ${entry.tool} (${entry.reason})`)
      if (values.audit) appendFileSync(values.audit, `${JSON.stringify(entry)}\n`)
    },
  })
  const child = spawn(server[0]!, server.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = new Promise<number>((resolve) => {
    child.on('error', (e) => (io.note(`the server could not be started: ${e.message}`), resolve(1)))
    child.on('close', (code) => resolve(code ?? 1))
  })
  const proxied = proxyMcp({ agentIn: io.stdin as never, agentOut: io.stdout as never, serverIn: child.stdin, serverOut: child.stdout }, gateway)
  await proxied
  child.kill()
  return exited.then(() => 0)
}
