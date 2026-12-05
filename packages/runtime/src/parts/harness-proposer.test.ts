import { describe, expect, it } from 'vitest'
import type { ToolExecutorContext } from '@buildaharness/harness'
import { ControlState } from '@buildaharness/harness'
import type { ChatMessage } from '../llm-client'
import { createBatchProposer, createFlatProposer, tracedToolPolicy, type FlatProposerPorts } from './harness-proposer'

type R = { kind: 'final'; content: string } | { kind: 'needs_approval'; content?: string }
const ctx = (extra: Partial<ToolExecutorContext> = {}): ToolExecutorContext => ({ currentTaskId: 't1', ...extra }) as ToolExecutorContext

function ports(step: FlatProposerPorts<R>['step'], over: Partial<FlatProposerPorts<R>> = {}): FlatProposerPorts<R> & { messages: ChatMessage[] } {
  return {
    messages: [],
    maxIterations: 2,
    controlPlane: { controlState: new ControlState() },
    step,
    fallback: (r) => r,
    notes: {
      review: { prefix: 'R:', message: (b) => `review ${b.join('|')}` },
      recovery: { prefix: 'F:', message: (b) => `failed ${b.join('|')}` },
      hypothesis: { prefix: 'H:', message: (b) => `hyp ${b}` },
      revision: { prefix: 'V:', message: (b) => `rev ${b}` },
      steering: (n) => `steer ${n.join('|')}`,
      investigation: (f) => `inv ${f.join('|')}`,
    },
    persistPause: async (r) => r,
    pauseError: () => new Error('paused'),
    ...over,
  }
}

describe('createFlatProposer', () => {
  it('continues while the step is not done, completes with the answer, and fails when the budget is spent', async () => {
    let n = 0
    const p = createFlatProposer(ports(async () => (++n === 1 ? { done: false, dispatchedAnyToolCall: true } : { done: true, result: { kind: 'final', content: 'ok' } })))
    expect(await p(ctx())).toEqual({ __harnessExecutionStatus: 'continue' })
    expect(await p(ctx())).toEqual({ __harnessExecutionStatus: 'complete', output: 'ok' })
    const over = (await p(ctx())) as Record<string, unknown>
    expect(over).toMatchObject({ __harnessExecutionStatus: 'failed', __harnessFailureKind: 'exhausted' })
  })
  it('puts the notes in front of the model by their wording and prefix', async () => {
    const pp = ports(async () => ({ done: false, dispatchedAnyToolCall: false }), { takeSteeringNotes: () => ['R:a', 'F:b', 'plain'] })
    await createFlatProposer(pp)(ctx())
    expect(pp.messages.map((m) => m.content)).toEqual(['steer plain', 'review a', 'failed b'])
  })
  it('throws the app pause error for a pause, after persisting it', async () => {
    let persisted = 0
    const p = createFlatProposer(ports(async () => ({ done: true, result: { kind: 'needs_approval' } }), { persistPause: async (r, i) => { persisted = i; return r } }))
    await expect(p(ctx())).rejects.toThrow('paused')
    expect(persisted).toBe(1)
  })
  it('shares one answer between subtasks and re-asks for a task served twice', async () => {
    let calls = 0
    const p = createFlatProposer(ports(async () => ({ done: true, result: { kind: 'final', content: `a${++calls}` } }), { shareAnswer: () => true, maxIterations: 9 }))
    expect(await p(ctx({ currentTaskId: 'x' }))).toMatchObject({ output: 'a1' })
    expect(await p(ctx({ currentTaskId: 'y' }))).toMatchObject({ output: 'a1' })
    expect(await p(ctx({ currentTaskId: 'y' }))).toMatchObject({ output: 'a2' })
  })
  it('asks once more with the weighing note', async () => {
    let calls = 0
    const pp = ports(async () => ({ done: true, result: { kind: 'final', content: `c${++calls}` } }), { weighAnswer: async (c) => (c === 'c1' ? 'weigh' : undefined), maxIterations: 9 })
    expect(await createFlatProposer(pp)(ctx())).toMatchObject({ output: 'c2' })
    expect(pp.messages.map((m) => m.content)).toEqual(['c1', 'weigh'])
  })
})

describe('createBatchProposer', () => {
  const res = (item: string) => ({ item, status: 'found' as const, content: item, sources: [item], callsUsed: 1, exhausted: false })
  it('runs probe, resolve, synthesize on separate iterations', async () => {
    const { proposer, sources, getBatchBudget } = createBatchProposer<string, ReturnType<typeof res>>({
      items: ['a', 'b'], userMessage: 'm',
      resolveItem: async (item) => res(item),
      resolveRemaining: async (probed) => ({ resolutions: probed, notAttempted: [] }),
      synthesize: async () => 'done',
      storeConfirmation: async () => 'id',
      confirmationError: () => new Error('confirm'),
    })
    expect(await proposer(ctx())).toEqual({ __harnessExecutionStatus: 'continue' })
    expect(await proposer(ctx())).toEqual({ __harnessExecutionStatus: 'continue' })
    expect(await proposer(ctx())).toEqual({ __harnessExecutionStatus: 'complete', output: 'done' })
    expect(sources.length).toBeGreaterThan(0)
    expect(getBatchBudget()).toBeDefined()
    await expect(proposer(ctx())).rejects.toThrow('after completion')
  })
})

describe('tracedToolPolicy', () => {
  it('traces each decision', () => {
    const seen: unknown[] = []
    const policy = tracedToolPolicy((i) => ({ decision: 'allow', reason: i.toolName }), (e) => seen.push(e), (tool, d) => ({ tool, d: d.decision }))
    expect(policy('read_file', 'LOW')).toEqual({ decision: 'allow', reason: 'read_file' })
    expect(seen).toEqual([{ tool: 'read_file', d: 'allow' }])
  })
})
