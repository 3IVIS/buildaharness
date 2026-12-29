// A model client over the `claude` command on this machine (`claude -p`), so a real model can be used with the person's own Claude login
// and no API key. Local only: the request goes to Claude through that command, the way the person's own terminal would send it. Each
// call is one `claude -p` run with no tools and no session, in a temporary folder, so nothing of the person's project is read by it.
// The cost the command reports is added up, so a measurement can stop at a limit.
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, ILLMClient } from '@buildaharness/runtime'

export interface ClaudeCliClient extends ILLMClient {
  /** Dollars the command has reported so far (0 when it reports none). */
  readonly totalCostUsd: number
  readonly calls: number
}

export type RunClaude = (args: string[], stdin: string) => Promise<string>

/** Where `claude` runs: a folder only this user can write. The shared temp folder would let another user's files be read by it. */
function privateCwd(): string {
  try {
    const dir = join(homedir(), '.buildaharness', 'claude-cwd')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
    return dir
  } catch {
    return mkdtempSync(join(tmpdir(), 'claude-cwd-'))
  }
}

const runClaudeProcess: RunClaude = (args, stdin) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.env.CLAUDE_PATH ?? 'claude', args, { cwd: privateCwd(), stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => reject(new Error(`the claude command could not be started: ${e.message}`)))
    // a failed run still answers in JSON, with what it cost and why: that is read by the caller
    child.on('close', (code) => (code === 0 || out.trim().startsWith('{') ? resolve(out) : reject(new Error(err.trim() || `claude exited with ${code}`))))
    child.stdin.end(stdin)
  })

export function createClaudeCliClient(options: { run?: RunClaude; model?: string } = {}): ClaudeCliClient {
  const run = options.run ?? runClaudeProcess
  let totalCostUsd = 0
  let calls = 0
  const ask = async (messages: ChatMessage[]): Promise<string> => {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const rest = messages.filter((m) => m.role !== 'system').map((m) => (m.role === 'user' ? m.content : `${m.role}: ${m.content}`)).join('\n\n')
    const args = ['-p', '--tools', '', '--setting-sources', 'user', '--output-format', 'json', ...(system ? ['--system-prompt', system] : []), ...(options.model ? ['--model', options.model] : [])]
    const raw = await run(args, rest)
    calls++
    let parsed: { result?: unknown; total_cost_usd?: unknown; is_error?: unknown }
    try {
      parsed = JSON.parse(raw) as typeof parsed
    } catch {
      throw new Error('the claude command did not answer in the expected form')
    }
    // counted before the error: a call that failed may still have cost money
    if (typeof parsed.total_cost_usd === 'number') totalCostUsd += parsed.total_cost_usd
    if (parsed.is_error === true) throw new Error(`claude reported an error: ${String(parsed.result ?? '').slice(0, 200)}`)
    return typeof parsed.result === 'string' ? parsed.result : ''
  }
  return {
    nativeToolCalls: false,
    get totalCostUsd() {
      return totalCostUsd
    },
    get calls() {
      return calls
    },
    async *callChat(messages) {
      yield await ask(messages)
    },
    callChatSync: (messages) => ask(messages),
    async callChatStructured(messages) {
      return { content: await ask(messages) }
    },
  }
}
