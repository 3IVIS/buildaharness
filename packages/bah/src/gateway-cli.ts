// `bah gateway`: starts the gateway on a local port, asks the person at this terminal for every call whose verdict is `ask`, appends
// every decision to an audit file, and runs until interrupted.
import { appendFileSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { createGateway, parsePolicy, type GatewayPolicy } from './gateway.js'
import { listenGateway, type RunningGateway } from './gateway-http.js'

export const GATEWAY_USAGE = `bah gateway --policy <policy.json> [--port <n>] [--audit <file.jsonl>] [--timeout <seconds>]

Starts a local gateway an existing agent asks before each tool call. It listens on 127.0.0.1 only and needs the bearer token it prints.
  POST /v1/tool-calls {agent, tool, input}   allow or deny (waits for you when the policy says "ask")
  POST /v1/usage {costUsd}                    adds to the spending total; every call is denied once the cap is reached
  GET  /v1/status                             the spending total, the cap and the counts
The policy file: {"default": "ask", "tools": {"read_file": "allow", "run_shell": "deny"}, "capUsd": 2}.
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
