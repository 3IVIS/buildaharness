// Differential regression gate for the tool loop (step G, loop step 4). Every scenario drives AgentLoop through
// runToolLoop / resumeToolLoop / runBatchToolLoop with a recording scripted model and snapshots everything observable:
// the messages sent on each model call, the options handed to the model, tool steps, trace events, debug lines,
// streamed tokens, the result and the pending state written to memory. The snapshots were taken from the code BEFORE
// the loop was moved into the shared `tool_loop` part; they must pass unchanged afterwards. Random ids (UUIDs) are
// replaced by stable tokens; nothing else is normalised.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import type { ChatMessage, ChatOptions, FsBackend, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import { AgentLoop, EMPTY_REPLY_NUDGE, OUT_OF_STEPS_NUDGE, toolLoopPendingKey, type ToolLoopResult } from './agent-loop.js'
import { createTurnControlPlaneState } from './tool-control-plane.js'
import type { TraceEvent } from './trace-events.js'
import type { DebugLogEntry } from './debug-log.js'
import type { AssistantToolStep } from './tool-step.js'
import type { FileToolsContext } from './file-tools.js'
import type { ShellToolsContext } from './shell-tools.js'
import type { ActionToolsContext } from './action-tools.js'

type Hook = (options: ChatOptions, log: (entry: unknown) => void) => Promise<void>
interface Step {
  /** The structured response, or an error the model call throws. */
  res: LLMStructuredResponse | Error
  /** Runs inside the call, the way a claude-cli backend calls its gate hooks. */
  hook?: Hook
}

/** A recording model: scripted structured responses in order, scripted streamed answers, everything logged. */
class RecordingLLM implements ILLMClient {
  readonly log: unknown[] = []
  private i = 0
  private streams: string[][]
  constructor(private readonly steps: Step[], streams: string[][] = []) {
    this.streams = streams
  }
  async *callChat(messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<string> {
    const chunks = this.streams.shift() ?? ['']
    this.log.push({ call: 'callChat', messages: structuredClone(messages), options: Object.keys(options).sort() })
    for (const c of chunks) yield c
  }
  async callChatSync(): Promise<string> {
    return ''
  }
  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    this.log.push({
      call: 'callChatStructured',
      messages: structuredClone(messages),
      tools: tools?.map((t) => t.name),
      options: Object.keys(options).filter((k) => options[k as keyof ChatOptions] !== undefined).sort(),
    })
    const step = this.steps[this.i++]
    if (!step) throw new Error('script exhausted')
    if (step.hook) await step.hook(options, (entry) => this.log.push({ hook: entry }))
    if (step.res instanceof Error) throw step.res
    return structuredClone(step.res)
  }
}

function backend(files: Record<string, string> = {}): FsBackend & { files: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(files))
  const dirs = new Set<string>(['/workspace'])
  return {
    files: map,
    async readTextFile(p) { return map.get(p) },
    async writeTextFile(p, c) { map.set(p, c) },
    async removeFile(p) { map.delete(p) },
    async mkdir(p) { dirs.add(p) },
    async readDir(dir) {
      const prefix = `${dir}/`
      return [...map.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => k.slice(prefix.length))
    },
    async realpath(p) {
      if (map.has(p) || dirs.has(p)) return p
      throw new Error(`ENOENT: ${p}`)
    },
  }
}

interface Rig {
  loop: AgentLoop
  llm: RecordingLLM
  events: unknown[]
  memory: InMemoryAdapter
  fs: ReturnType<typeof backend>
}

function rig(steps: Step[], opts: { streams?: string[][]; maxSteps?: number; files?: Record<string, string>; shell?: boolean; email?: boolean; noFiles?: boolean } = {}): Rig {
  const memory = new InMemoryAdapter()
  const fs = backend(opts.files ?? { '/workspace/notes.txt': 'hello notes' })
  const llm = new RecordingLLM(steps, opts.streams)
  const events: unknown[] = []
  const fileTools: FileToolsContext | undefined = opts.noFiles ? undefined : { backend: fs, workspaceRoot: '/workspace' }
  const shellTools: ShellToolsContext | undefined = opts.shell ? ({ backend: fs, workspaceRoot: '/workspace', execute: async () => ({ stdout: '', stderr: '', exitCode: 0 }) } as unknown as ShellToolsContext) : undefined
  const actionTools: ActionToolsContext | undefined = opts.email ? { backend: fs, workspaceRoot: '/workspace', sendEmail: async () => ({ provider: 'smtp' as const }) } : undefined
  const loop = new AgentLoop(
    memory, llm, () => 'test-model', fileTools, undefined, shellTools, actionTools, new InMemoryReminderStore(memory), opts.maxSteps ?? 5,
    (e: TraceEvent) => events.push({ trace: e }),
    (e: DebugLogEntry) => events.push({ debug: e }),
  )
  return { loop, llm, events, memory, fs }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

function norm(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => (v === undefined ? '__undefined__' : v)).replace(UUID, '<uuid>'))
}

const call = (id: string, name: string, input: Record<string, unknown>) => ({ id, name, input })
const tc = (...calls: ReturnType<typeof call>[]): Step => ({ res: { content: '', toolCalls: calls } })
const say = (content: string): Step => ({ res: { content } })

interface Run {
  tokens: string[]
  steps: unknown[]
  usage: unknown[]
}

async function drive(r: Rig, state?: ReturnType<typeof createTurnControlPlaneState>, extra: { onToken?: boolean; risk?: 'LOW' | 'UNKNOWN' } = {}): Promise<{ result: ToolLoopResult; run: Run }> {
  const run: Run = { tokens: [], steps: [], usage: [] }
  const result = await r.loop.runToolLoop(
    'sess', [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'earlier reply' }], 'do the thing', 'SYSTEM',
    extra.onToken === false ? undefined : (t) => run.tokens.push(t),
    (s: AssistantToolStep) => run.steps.push(s),
    (u) => run.usage.push(u),
    extra.risk ?? 'LOW', state,
  )
  return { result, run }
}

async function snap(name: string, r: Rig, result: unknown, run: Run | undefined, extra: Record<string, unknown> = {}): Promise<void> {
  const pending = result && typeof result === 'object' && 'pendingActionId' in (result as object)
    ? await r.memory.get(toolLoopPendingKey((result as { pendingActionId: string }).pendingActionId))
    : undefined
  const body = norm({ result, run, pending, model: r.llm.log, events: r.events, ...extra })
  expect(JSON.stringify(body, null, 1)).toMatchSnapshot(name)
}

afterEach(() => { vi.restoreAllMocks() })

describe('tool loop differential snapshots', () => {
  it('final answer, no tools, no streaming consumer', async () => {
    const r = rig([say('plain answer')])
    const { result, run } = await drive(r, undefined, { onToken: false })
    await snap('final-no-token', r, result, run)
  })

  it('final answer delivered once through onToken when no tool was dispatched here (claude-cli shape)', async () => {
    const r = rig([say('grounded answer')])
    const { result, run } = await drive(r)
    await snap('final-direct-token', r, result, run)
  })

  it('one tool call, then a streamed re-asked final answer', async () => {
    const r = rig([tc(call('t1', 'read_file', { path: 'notes.txt' })), say('it says hello')], { streams: [['it says ', 'hello']] })
    const { result, run } = await drive(r)
    await snap('one-tool-streamed', r, result, run)
  })

  it('several tool calls in one response, executed in order, results folded', async () => {
    const r = rig([
      tc(call('t1', 'read_file', { path: 'notes.txt' }), call('t2', 'list_directory', { path: '.' }), call('t3', 'list_reminders', {})),
      say('done'),
    ], { streams: [['done']] })
    const { result, run } = await drive(r)
    await snap('several-tools', r, result, run)
  })

  it('a tool call denied by the live control state is reported and answered with a denial result', async () => {
    const r = rig([tc(call('t1', 'read_file', { path: 'notes.txt' })), say('could not read')], { streams: [['could not read']] })
    const state = createTurnControlPlaneState(['read_file'])
    const { ControlState } = await import('@buildaharness/harness')
    state.controlState = new ControlState({ permission: 'DENY' })
    const { result, run } = await drive(r, state)
    await snap('denied-by-gate', r, result, run)
  })

  it('REQUIRE_APPROVAL on a read-only call ends the loop as an escalation', async () => {
    const r = rig([tc(call('t1', 'read_file', { path: 'notes.txt' }))])
    const { result, run } = await drive(r, undefined, { risk: 'UNKNOWN' })
    await snap('require-approval-escalates', r, result, run)
  })

  it('a made-up tool name goes back to the model as an error and is not a policy question', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = rig([tc(call('t1', 'teleport', { to: 'mars' })), say('sorry')], { streams: [['sorry']] })
    const { result, run } = await drive(r)
    await snap('made-up-tool', r, result, run)
  })

  it('a missing file is a negative answer, a thrown tool error is a failure; both reach the model as results', async () => {
    const r = rig([tc(call('t1', 'read_file', { path: 'nope.txt' }), call('t2', 'read_file', { path: '../outside.txt' })), say('neither exists')], { streams: [['neither exists']] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const state = createTurnControlPlaneState(['read_file'])
    const { result, run } = await drive(r, state)
    await snap('tool-errors', r, result, run, { outcomes: state.diagnostics ? 'present' : 'none' })
  })

  it('repeated failures pile up in the control state until the gate refuses the next call', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const steps: Step[] = []
    for (let i = 0; i < 12; i++) steps.push(tc(call(`t${i}`, 'fetch_url', { url: `https://example.test/${i}` })))
    steps.push(say('gave up'))
    const r = rig(steps, { maxSteps: 20, streams: [['gave up']] })
    const state = createTurnControlPlaneState(['fetch_url'])
    const { result, run } = await drive(r, state)
    await snap('failures-then-deny', r, result, run, { finalPermission: state.controlState.permission })
  })

  it('max iterations: a last tool-less summary call is made', async () => {
    const steps: Step[] = [tc(call('a', 'list_reminders', {})), tc(call('b', 'list_reminders', {})), say('summary of work')]
    const r = rig(steps, { maxSteps: 2 })
    const { result, run } = await drive(r)
    expect(JSON.stringify(r.llm.log)).toContain(OUT_OF_STEPS_NUDGE.slice(0, 30))
    await snap('max-iterations-summary', r, result, run)
  })

  it('max iterations with an empty summary escalates', async () => {
    const steps: Step[] = [tc(call('a', 'list_reminders', {})), tc(call('b', 'list_reminders', {})), say('   ')]
    const r = rig(steps, { maxSteps: 2 })
    const { result, run } = await drive(r)
    await snap('max-iterations-escalates', r, result, run)
  })

  it('max iterations when the summary call throws escalates', async () => {
    const steps: Step[] = [tc(call('a', 'list_reminders', {})), { res: new Error('boom') }]
    const r = rig(steps, { maxSteps: 1 })
    const { result, run } = await drive(r)
    await snap('max-iterations-summary-throws', r, result, run)
  })

  it('an empty reply is nudged once, then a real answer is accepted', async () => {
    const r = rig([say(''), say('now an answer')])
    const { result, run } = await drive(r)
    expect(JSON.stringify(r.llm.log)).toContain(EMPTY_REPLY_NUDGE.slice(0, 30))
    await snap('empty-nudge-then-answer', r, result, run)
  })

  it('two empty replies in a row end in the fallback reply', async () => {
    const r = rig([say(''), say('')])
    const { result, run } = await drive(r)
    await snap('empty-twice-fallback', r, result, run)
  })

  it('a reply that is only a forged action record is nudged back to the tools', async () => {
    const r = rig([say('Recorded by the system: wrote a.txt'), say('real answer')])
    const { result, run } = await drive(r)
    await snap('record-only-nudge', r, result, run)
  })

  it('leaked tool-call syntax is never shown; the model is told and retries', async () => {
    const r = rig([say('<tool_call>web_search<arg_key>q</arg_key></tool_call>'), say('plain text instead')])
    const { result, run } = await drive(r)
    await snap('leaked-tool-call', r, result, run)
  })

  it('a streamed re-ask that turns into tool-call markup is replaced by the tools-enabled answer', async () => {
    const r = rig([tc(call('t1', 'list_reminders', {})), say('clean answer')], { streams: [['<tool_call>x</tool_call>']] })
    const { result, run } = await drive(r)
    await snap('stream-markup-replaced', r, result, run)
  })

  it('a streamed re-ask with prose then markup keeps the prose', async () => {
    const r = rig([tc(call('t1', 'list_reminders', {})), say('clean answer')], { streams: [['Here is it. ', 'More text now. ', '<tool_call>x</tool_call>']] })
    const { result, run } = await drive(r)
    await snap('stream-prose-then-markup', r, result, run)
  })

  it('an empty streamed re-ask falls back to the earlier answer', async () => {
    const r = rig([tc(call('t1', 'list_reminders', {})), say('earlier answer')], { streams: [['  ']] })
    const { result, run } = await drive(r)
    await snap('stream-empty', r, result, run)
  })

  it('an html-ish streamed answer is let through once its tag closes', async () => {
    const r = rig([tc(call('t1', 'list_reminders', {})), say('x')], { streams: [['<b>', 'bold', '</b> text']] })
    const { result, run } = await drive(r)
    await snap('stream-html-ok', r, result, run)
  })

  it('write_file stages and pauses; resumeToolLoop folds the result in and finishes', async () => {
    const r = rig([tc(call('w1', 'write_file', { path: 'out.txt', content: 'data' })), say('written')], { streams: [['written']] })
    const { result, run } = await drive(r)
    await snap('write-pauses', r, result, run)
    const pendingId = (result as { pendingActionId: string }).pendingActionId
    const state = (await r.memory.get(toolLoopPendingKey(pendingId))) as never
    const resumed = await r.loop.resumeToolLoop(state, 'Wrote out.txt', (t) => run.tokens.push(t))
    await snap('write-resumed', r, resumed, run)
  })

  it('write_file over an existing unread file is rejected as a tool error', async () => {
    const r = rig([tc(call('w1', 'write_file', { path: 'notes.txt', content: 'new' }), call('w2', 'list_reminders', {})), say('read first')], { streams: [['read first']] })
    const { result, run } = await drive(r)
    await snap('write-unread-rejected', r, result, run)
  })

  it('write_file after reading the file in the same turn stages', async () => {
    const r = rig([tc(call('r1', 'read_file', { path: 'notes.txt' })), tc(call('w1', 'write_file', { path: 'notes.txt', content: 'new' }))])
    const { result, run } = await drive(r)
    await snap('write-after-read', r, result, run)
  })

  it('a staging call outside the workspace is rejected back to the model', async () => {
    const r = rig([tc(call('w1', 'write_file', { path: '../x.txt', content: 'x' })), say('ok')], { streams: [['ok']] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const state = createTurnControlPlaneState(['write_file'])
    const { result, run } = await drive(r, state)
    await snap('write-outside-rejected', r, result, run)
  })

  it('run_shell_command stages and pauses', async () => {
    const r = rig([tc(call('s1', 'run_shell_command', { command: 'ls', cwd: '/workspace' }))], { shell: true })
    const { result, run } = await drive(r)
    await snap('shell-pauses', r, result, run)
  })

  it('send_email stages and pauses', async () => {
    const r = rig([tc(call('e1', 'send_email', { to: 'a@b.co', subject: 'Hi', body: 'Text' }))], { email: true })
    const { result, run } = await drive(r)
    await snap('email-pauses', r, result, run)
  })

  it('a write_file call without file tools configured throws', async () => {
    const r = rig([tc(call('w1', 'write_file', { path: 'a', content: 'b' }))], { noFiles: true })
    const err = await drive(r).then(() => 'no error', (e: Error) => e.message)
    await snap('write-unconfigured-throws', r, err, undefined)
  })

  it('claude-cli shape: an adopted __staged_action (write) pauses without a resume handle', async () => {
    const r = rig([tc(call('x1', '__staged_action', { id: 'pending-1', kind: 'write', path: 'n.txt', content: 'zz' }))])
    const { result, run } = await drive(r)
    await snap('adopted-write', r, result, run)
  })

  it('claude-cli shape: adopted shell and email', async () => {
    const r1 = rig([tc(call('x1', '__staged_action', { id: 'pending-2', kind: 'shell', command: 'cat /etc/passwd', cwd: '/workspace' }))])
    const a = await drive(r1)
    const r2 = rig([tc(call('x1', '__staged_action', { id: 'pending-3', kind: 'email', to: 'a@b.co', subject: 'S', body: 'B', cc: 'c@d.co' }))])
    const b = await drive(r2)
    await snap('adopted-shell-email', r1, [a.result, b.result], a.run, { second: norm(r2.llm.log) })
  })

  it('claude-cli shape: gate hooks run inside the model call (allow, deny, report, execute)', async () => {
    const hook: Hook = async (o, log) => {
      log({ allow: await o.onToolProposal?.('read_file', { path: 'a.txt' }) })
      await o.onToolResult?.('read_file', { path: 'a.txt' }, 'content of a', true, false)
      await o.onToolResult?.('fetch_url', { url: 'https://x.test' }, 'page text', true, false)
      await o.onToolResult?.('read_file', { path: 'gone.txt' }, 'File not found: gone.txt', false, true)
      log({ execute: await o.onToolExecute?.('fetch_url', { url: 'https://x.test' }) })
      log({ recallUnavailable: await o.onToolExecute?.('recall_memory', { query: 'q' }) })
      o.onToolStep?.({ tool: 'read_file', input: { path: 'a.txt' } } as never)
      log({ unknown: await o.onToolProposal?.('write_file', { path: 'w' }) })
    }
    const r = rig([{ res: { content: 'answer after hooks' }, hook }])
    const state = createTurnControlPlaneState(['read_file'])
    const { result, run } = await drive(r, state)
    await snap('claude-cli-hooks', r, result, run, { negativeCount: state.controlState.permission })
  })

  it('claude-cli shape: 13 failed reports close the gate, the model sees the denial, the denial is reported', async () => {
    const hook: Hook = async (o, log) => {
      for (let i = 0; i < 13; i++) await o.onToolResult?.('read_file', { path: `m${i}` }, `File not found: m${i}`, false, false)
      log({ gate: await o.onToolProposal?.('read_file', { path: 'next' }) })
    }
    const r = rig([{ res: { content: 'stopped' }, hook }])
    const state = createTurnControlPlaneState(['read_file'])
    const { result, run } = await drive(r, state)
    await snap('claude-cli-deny-after-failures', r, result, run)
  })

  it('claude-cli shape: UNKNOWN risk denies a proposal', async () => {
    const hook: Hook = async (o, log) => { log({ gate: await o.onToolProposal?.('read_file', { path: 'x' }) }) }
    const r = rig([{ res: { content: 'ok' }, hook }])
    const { result, run } = await drive(r, undefined, { risk: 'UNKNOWN' })
    await snap('claude-cli-unknown-risk', r, result, run)
  })

  it('a model call that throws propagates', async () => {
    const r = rig([{ res: new Error('network down') }])
    const err = await drive(r).then(() => 'no error', (e: Error) => e.message)
    await snap('model-throws', r, err, undefined)
  })

  it('batch research: three items, probes then remaining, synthesized reply', async () => {
    const steps: Step[] = [say('item one found'), say('item two found'), say('item three found'), say('combined reply')]
    const r = rig(steps)
    const run: Run = { tokens: [], steps: [], usage: [] }
    const result = await r.loop.runBatchToolLoop(['one', 'two', 'three'], 'sess', 'look up one two three', 'SYSTEM', (t) => run.tokens.push(t), (s) => run.steps.push(s), (u) => run.usage.push(u))
    await snap('batch-three-items', r, result, run)
  })

  it('batch research: items that use tools and a budget; per-item sub-loops share the control plane', async () => {
    const steps: Step[] = [
      tc(call('a1', 'list_reminders', {})), say('one found'),
      tc(call('b1', 'read_file', { path: 'notes.txt' })), say('two found'),
      say('three found'),
      say('combined reply'),
    ]
    const r = rig(steps)
    const run: Run = { tokens: [], steps: [], usage: [] }
    const state = r.loop.createControlPlaneState()
    const result = await r.loop.runBatchToolLoop(['one', 'two', 'three'], 'sess', 'look up', 'SYSTEM', (t) => run.tokens.push(t), (s) => run.steps.push(s), undefined, state)
    await snap('batch-with-tools', r, result, run)
  })
})
