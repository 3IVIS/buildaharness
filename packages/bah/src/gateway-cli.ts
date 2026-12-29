// `bah gateway`: starts the gateway on a local port, asks the person at this terminal for every call whose verdict is `ask`, appends
// every decision to an audit file, and runs until interrupted.
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, createReadStream, openSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { ReadStream as TtyReadStream, isatty } from 'node:tty'
import type { Readable, Writable } from 'node:stream'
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

export interface Asker {
  ask(question: string): Promise<boolean>
  close(): void
}

/**
 * Yes/no questions on one input, one at a time, over one reader for as long as it is open. A line that arrives while no question is
 * on screen is thrown away, so an answer typed early or twice never decides a later question. No answer in time is a no.
 */
export function createAsker(input: Readable, output: Writable, timeoutMs: number, discardMs = 0): Asker {
  const rl = createInterface({ input, output })
  let answer: ((yes: boolean) => void) | undefined
  let closed = false
  let queue: Promise<unknown> = Promise.resolve()
  const settle = (yes: boolean): void => {
    const done = answer
    answer = undefined
    done?.(yes)
  }
  const end = (): void => {
    closed = true
    settle(false)
  }
  rl.on('line', (line) => settle(/^y(es)?$/i.test(line.trim())))
  rl.on('close', end)
  rl.on('error', end)
  input.on('error', end)
  // readline swallows Ctrl-C while it holds the terminal
  rl.on('SIGINT', () => void process.kill(process.pid, 'SIGINT'))
  return {
    ask(question) {
      const turn = queue
        // whatever was already waiting to be read is taken in, and dropped, before the question is shown
        .then(() => new Promise<void>((resolve) => void setTimeout(resolve, discardMs)))
        .then(
        () =>
          new Promise<boolean>((resolve) => {
            if (closed) return resolve(false)
            if ((rl as { terminal?: boolean }).terminal) rl.write(null, { ctrl: true, name: 'u' }) // drop a half-typed line
            const timer = setTimeout(() => settle(false), timeoutMs)
            answer = (yes) => (clearTimeout(timer), resolve(yes))
            output.write(`${question} [y/N] `)
          }),
      )
      queue = turn
      return turn
    },
    close() {
      end()
      rl.close()
    },
  }
}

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
  const checked = checkOptions(values)
  if (checked) return { ok: false, message: checked.message, code: checked.code }
  const timeoutMs = Number(values.timeout ?? 120) * 1000
  const note = options.note ?? ((line: string) => void process.stdout.write(`${line}\n`))
  // reading from the start, so that what is typed while nothing is asked is dropped as it comes
  const asker = options.prompt ? undefined : createAsker(process.stdin, process.stdout, timeoutMs)
  const prompt = options.prompt ?? ((question: string) => asker!.ask(question))
  const gateway = createGateway({
    policy: parsed.policy,
    ask: async (r) => ((await prompt(`${r.agent} wants to use ${r.tool}: ${r.summary}\nAllow it?`)) ? 'approve' : 'decline'),
    audit: (entry) => {
      note(`${entry.decision === 'allow' ? 'allowed' : 'denied '} ${entry.tool} (${entry.reason})`)
      if (values.audit) appendFileSync(values.audit, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    },
  })
  const running = await listenGateway(gateway, { port: values.port ? Number(values.port) : 0 })
  note(`Gateway listening on http://127.0.0.1:${running.port}`)
  note(`Bearer token: ${running.token}`)
  return { ok: true, run: { running, policy: parsed.policy } }
}

/** What would otherwise fail later, or silently deny everything: a bad number, or an audit file that cannot be written. */
function checkOptions(values: { timeout?: string | boolean; port?: string | boolean; audit?: string | boolean }): { message: string; code: number } | undefined {
  if (values.timeout !== undefined && !(Number(values.timeout) > 0)) return { message: '--timeout must be a number of seconds above zero', code: 2 }
  if (values.port !== undefined && !(Number.isInteger(Number(values.port)) && Number(values.port) >= 0 && Number(values.port) < 65536)) return { message: '--port must be a port number', code: 2 }
  if (typeof values.audit === 'string') {
    try {
      appendFileSync(values.audit, '', { mode: 0o600 })
    } catch (e) {
      return { message: `the audit file cannot be written: ${e instanceof Error ? e.message : String(e)}`, code: 1 }
    }
  }
  return undefined
}

export const MCP_USAGE = `bah gateway mcp --policy <policy.json> [--audit <file.jsonl>] [--timeout <seconds>] -- <server command> [arguments]

Runs an MCP server (stdio) with the gateway in front of its tools: the agent talks to this command as if it were the server. A tool
call is decided by the policy; a denied call is answered to the agent as a tool error and never reaches the server. Questions are
asked on your terminal (/dev/tty), not on the MCP channel; with no terminal, a call the policy leaves to you is denied.
Notes go to stderr, because stdout is the MCP channel.`

/** The terminal as a stream that can be closed while a read is pending (a file stream on a terminal cannot, and eats the next line). */
function openTerminal(path: string): Readable {
  const fd = openSync(path, 'r')
  if (isatty(fd)) return new TtyReadStream(fd)
  closeSync(fd)
  return createReadStream(path)
}

let terminalQueue: Promise<unknown> = Promise.resolve()

/**
 * A yes/no question put to the person on their terminal (/dev/tty, not the MCP channel). The terminal is opened for the question and
 * closed after it, because the agent may be reading the same one. Anything that goes wrong (no terminal, the terminal closes, no
 * answer in time) is a no: a question that cannot be asked must never allow the call, and must not stop the proxy.
 */
export function askOnTerminal(question: string, timeoutMs: number, terminal = '/dev/tty'): Promise<boolean> {
  const turn = terminalQueue.then(async () => {
    let input: Readable
    try {
      input = openTerminal(terminal)
    } catch {
      return false
    }
    const asker = createAsker(input, process.stderr, timeoutMs, 150)
    try {
      return await asker.ask(question)
    } finally {
      asker.close()
      input.destroy()
    }
  })
  terminalQueue = turn.catch(() => false)
  return turn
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
  const checked = checkOptions(values)
  if (checked) {
    io.note(checked.message)
    return checked.code
  }
  const timeoutMs = Number(values.timeout ?? 120) * 1000
  const ask = (question: string): Promise<boolean> => askOnTerminal(question, timeoutMs)
  const gateway = createGateway({
    policy: parsed.policy,
    ask: async (r) => ((await ask(`${r.agent} wants to use ${r.tool}: ${r.summary}\nAllow it?`)) ? 'approve' : 'decline'),
    audit: (entry) => {
      io.note(`${entry.decision === 'allow' ? 'allowed' : 'denied '} ${entry.tool} (${entry.reason})`)
      if (values.audit) appendFileSync(values.audit, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    },
  })
  const child = spawn(server[0]!, server.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] })
  let killed = false
  const exited = new Promise<number>((resolve) => {
    child.on('error', (e) => (io.note(`the server could not be started: ${e.message}`), resolve(1)))
    child.on('close', (code) => resolve(killed ? 0 : (code ?? 1)))
  })
  await proxyMcp({ agentIn: io.stdin as never, agentOut: io.stdout as never, serverIn: child.stdin, serverOut: child.stdout }, gateway, 'mcp-client', io.note)
  // the server's input is closed: give it time to finish what was allowed before stopping it
  const timer = setTimeout(() => {
    killed = true
    child.kill()
  }, 5000)
  const code = await exited
  clearTimeout(timer)
  return code
}
