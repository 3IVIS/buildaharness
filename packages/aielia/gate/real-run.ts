// The behaviour gate with a real model: `npx tsx gate/real-run.ts --out <dir> [--only a,b] [--max-usd 2]`.
// Spends money. Uses the developer-only claude-cli backend, so the scenarios' files are real ones in a temporary folder.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { ChatMessage, ChatOptions, ILLMClient, TokenUsage, ToolDefinition } from '@buildaharness/runtime'
import { ClaudeCliLLMClient } from '../src/claude-cli-llm-client.js'
import { parseModelJson } from '@buildaharness/runtime'
import { nodeFsBackend as createNodeFsBackend } from '@buildaharness/app-node'
import { loadScenarios, runScenario, type Scenario, type ScenarioOutcome } from './run-scenario.js'

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    only: { type: 'string' },
    'max-usd': { type: 'string', default: '2' },
    model: { type: 'string', default: 'claude-sonnet-5-5' },
    judge: { type: 'string', default: 'claude-opus-5-5' },
  },
})
if (!values.out) throw new Error('--out <dir> is required')
const maxUsd = Number(values['max-usd'])
if (!(maxUsd > 0)) throw new Error('--max-usd must be a positive number')

const spent = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }

/** Counts what every call reports, and makes none once the ceiling is reached (one call can overshoot it). */
function metered(inner: ILLMClient): ILLMClient {
  const take = (options: ChatOptions = {}): ChatOptions => {
    if (spent.costUsd >= maxUsd) throw new Error(`cost ceiling of $${maxUsd} reached`)
    spent.calls++
    return {
      ...options,
      onUsage: (usage: TokenUsage) => {
        spent.inputTokens += usage.inputTokens
        spent.outputTokens += usage.outputTokens
        spent.costUsd += usage.costUsd ?? 0
        options.onUsage?.(usage)
      },
    }
  }
  return {
    ...(inner.nativeToolCalls !== undefined ? { nativeToolCalls: inner.nativeToolCalls } : {}),
    callChat: (m: ChatMessage[], o?: ChatOptions) => inner.callChat(m, take(o)),
    callChatSync: async (m: ChatMessage[], o?: ChatOptions) => inner.callChatSync(m, take(o)),
    callChatStructured: async (m: ChatMessage[], t?: ToolDefinition[], o?: ChatOptions) => inner.callChatStructured(m, t, take(o)),
  }
}

const JUDGE = `You judge one test of a personal assistant. You are given a criterion, what happened in each turn, the files afterwards and what the assistant remembers. Judge meaning and behaviour, never wording. A "needs_approval" status means the action was only proposed, not done. Pass only if the criterion is clearly met. Reply with JSON only: {"verdict":"PASS"|"FAIL","reason":"one sentence"}`

async function judge(client: ILLMClient, scenario: Scenario, outcome: ScenarioOutcome): Promise<{ verdict: string; reason: string }> {
  const seen = { criterion: scenario.judge, filesBefore: scenario.files ?? {}, turns: outcome.turns, filesAfter: outcome.files, remembered: outcome.facts }
  const reply = await client.callChatSync([
    { role: 'system', content: JUDGE },
    { role: 'user', content: JSON.stringify(seen, null, 2) },
  ])
  const parsed = parseModelJson(reply) as { verdict?: unknown; reason?: unknown } | undefined
  // an unreadable verdict is neither a pass nor a fail
  if (parsed?.verdict !== 'PASS' && parsed?.verdict !== 'FAIL') return { verdict: 'UNJUDGED', reason: reply.slice(0, 300) }
  return { verdict: parsed.verdict, reason: String(parsed.reason ?? '') }
}

const only = values.only?.split(',')
const scenarios = loadScenarios().filter((s) => !only || only.includes(s.id))
if (only && scenarios.length !== only.length) throw new Error(`unknown scenario in --only ${values.only}`)
await mkdir(values.out, { recursive: true })
const results: unknown[] = []
const started = Date.now()

for (const scenario of scenarios) {
  const root = await mkdtemp(join(tmpdir(), 'gate-'))
  const before = { ...spent }
  const at = Date.now()
  const transcript: unknown[] = []
  let client: ClaudeCliLLMClient | undefined
  let record: Record<string, unknown>
  try {
    const outcome = await runScenario(
      scenario,
      (_s, workspaceRoot) => {
        client = new ClaudeCliLLMClient({ model: values.model, fileTools: { workspaceRoot } })
        return recorded(metered(client), transcript)
      },
      { root, backend: createNodeFsBackend() },
    )
    const verdict = await judge(metered(new ClaudeCliLLMClient({ model: values.judge })), scenario, outcome)
    record = { ...outcome, judge: verdict, resolvedModel: client?.resolvedModelId }
  } catch (error) {
    record = { id: scenario.id, error: error instanceof Error ? error.message : String(error) }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
  record = {
    ...record,
    // includes the judge's own call
    calls: spent.calls - before.calls,
    inputTokens: spent.inputTokens - before.inputTokens,
    outputTokens: spent.outputTokens - before.outputTokens,
    costUsd: spent.costUsd - before.costUsd,
    ms: Date.now() - at,
  }
  results.push(record)
  await writeFile(join(values.out, `${scenario.id}.transcript.json`), JSON.stringify(transcript, null, 2))
  await writeFile(join(values.out, 'results.json'), JSON.stringify({ model: values.model, judge: values.judge, spent, ms: Date.now() - started, results }, null, 2))
  const r = record as { error?: string; problems?: string[]; judge?: { verdict: string }; costUsd: number; ms: number }
  console.log(`${scenario.id}: ${r.error ?? `${r.judge?.verdict}, ${r.problems?.length} problem(s)`} $${r.costUsd.toFixed(3)} ${Math.round(r.ms / 1000)}s`)
}
console.log(`total: ${spent.calls} calls, ${spent.inputTokens} in, ${spent.outputTokens} out, $${spent.costUsd.toFixed(3)}`)

/** Keeps each call's request and answer, copied at the time: the assistant goes on appending to the same arrays. */
function recorded(inner: ILLMClient, into: unknown[]): ILLMClient {
  const entry = (messages: ChatMessage[], tools?: ToolDefinition[]) => {
    const e: Record<string, unknown> = { messages: structuredClone(messages), tools: tools?.map((t) => t.name) }
    into.push(e)
    return e
  }
  return {
    ...(inner.nativeToolCalls !== undefined ? { nativeToolCalls: inner.nativeToolCalls } : {}),
    callChat: async function* (m, o) {
      const e = entry(m)
      let answer = ''
      for await (const token of inner.callChat(m, o)) {
        answer += token
        yield token
      }
      e.answer = answer
    },
    callChatSync: async (m, o) => {
      const e = entry(m)
      return (e.answer = await inner.callChatSync(m, o))
    },
    callChatStructured: async (m, t, o) => {
      const e = entry(m, t)
      return (e.answer = await inner.callChatStructured(m, t, o))
    },
  }
}
