// Differential regression gate for the harness turn (step G, chat_loop step 5). Every scenario drives HarnessBridge.run with a
// scripted proposer and snapshots everything observable: the outcome, the trace events, the progress callbacks, and every
// write to the memory adapter, the checkpoint store and the experience store. The snapshots were taken from the code BEFORE
// run/resume, the checkpoint and the attempt cap moved into the shared `harness_turn` part; they must pass unchanged
// afterwards. Dates are fixed; timestamps and UUIDs are replaced by tokens; nothing else is normalised.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { InMemoryExperienceStore, EscalationHalt, makeSurfaceBlocker } from '@buildaharness/harness'
import type { ExperienceStore, Task } from '@buildaharness/harness'
import { InMemoryAdapter } from '@buildaharness/runtime'
import type { ILLMClient, ChatMessage, ChatOptions, LLMStructuredResponse, ToolDefinition, MemoryAdapter } from '@buildaharness/runtime'
import { HarnessBridge, type HarnessRunParams } from './harness-bridge.js'
import { PlanService } from './plan-service.js'
import { AssistantSession, resumeAttemptsKey, RESUME_ATTEMPT_CAP } from './assistant-session.js'
import { resumeAttemptsKey as partKey, RESUME_ATTEMPT_CAP as partCap, harnessTurnRunId } from '@buildaharness/runtime'
import type { PlanRecord } from './plan-store.js'
import type { TraceEvent } from './trace-events.js'
import { toHarnessTasks } from './task-mapping.js'
import type { UserFact } from './fact-extraction.js'

class NoopLLM implements ILLMClient {
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(_m: ChatMessage[], _t?: ToolDefinition[], _o: ChatOptions = {}): Promise<LLMStructuredResponse> { return { content: '' } }
}

type Log = unknown[]

const summarise = (value: unknown): unknown => {
  const v = value as { progress?: unknown; runState?: { taskGraph?: { tasks?: Array<{ id: string; status: string }> } } } | null
  if (v && typeof v === 'object' && v.progress) return { checkpoint: { progress: v.progress, tasks: v.runState?.taskGraph?.tasks?.map((t) => `${t.id}:${t.status}`) } }
  return value
}

/** Wraps a memory adapter and records every mutation (set / delete), keyed by a store label. */
function recording(label: string, inner: MemoryAdapter, log: Log): MemoryAdapter {
  return {
    get: (key: string) => inner.get(key),
    async set(key: string, value: unknown, mode?: never) {
      log.push({ store: label, op: 'set', key, value: summarise(value) })
      return inner.set(key, value, mode)
    },
    async delete(key: string) {
      log.push({ store: label, op: 'delete', key })
      return inner.delete(key)
    },
    list: (prefix?: string) => (inner as { list?: (p?: string) => Promise<string[]> }).list?.(prefix),
  } as unknown as MemoryAdapter
}

function recordingExperience(inner: InMemoryExperienceStore, log: Log): ExperienceStore {
  return new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver)
      if (typeof v !== 'function') return v
      return (...args: unknown[]) => {
        if (typeof prop === 'string' && /^(update|add|set|record|journal|teach)/i.test(prop)) log.push({ store: 'experience', op: prop, args })
        return (v as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  }) as ExperienceStore
}

const classification = {
  riskLevel: 'LOW' as const, riskReason: 'test', requiresApproval: false, isTrivial: false, decomposedTasks: null,
  isReminderRequest: false, isBulkReminderRequest: false, isAbandonRequest: false, matchedPlanTemplate: null,
  needsMultiStepPlan: false, statesDurableFacts: [],
}

interface Rig {
  bridge: HarnessBridge
  log: Log
  memory: InMemoryAdapter
  checkpoints: InMemoryAdapter
  trace: TraceEvent[]
}

function rig(oneLoopMode: 'enabled' | 'disabled' = 'enabled', layerPolicyMode: 'static' | 'shadow' | 'adaptive' = 'static'): Rig {
  const log: Log = []
  const rawMemory = new InMemoryAdapter()
  const rawCheckpoints = new InMemoryAdapter({ scope: 'thread', namespace: 'checkpoints' })
  const memory = recording('memory', rawMemory, log)
  const checkpoints = recording('checkpoints', rawCheckpoints, log)
  const trace: TraceEvent[] = []
  const session = new AssistantSession(memory, checkpoints, undefined, () => undefined, undefined, undefined, undefined)
  const bridge = new HarnessBridge(memory, recordingExperience(new InMemoryExperienceStore(), log), checkpoints, new NoopLLM(), () => undefined, 5, new PlanService(memory), session, (e) => { trace.push(e); log.push({ trace: e }) }, oneLoopMode, layerPolicyMode)
  return { bridge, log, memory: rawMemory, checkpoints: rawCheckpoints, trace }
}

const fact = (text: string, extra: Partial<UserFact> = {}): UserFact => ({ text, extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 't', durable: true, source: 'user_asserted', ...extra })

const task = (id: string, risk: 'LOW' | 'MEDIUM' | 'HIGH', deps: string[] = []): Task => toHarnessTasks([{ id, description: `Task ${id}`, depends_on: deps, riskLevel: risk }], 'LOW')[0]!

const plan = (): PlanRecord => ({ templateName: null, successCriteria: 'Everything is done.', rationale: 'because', tasks: [], mode: 'active', executingOnPlan: false } as unknown as PlanRecord)

const params = (log: Log, extra: Partial<HarnessRunParams> = {}): HarnessRunParams => ({
  sessionId: 's1', userMessage: 'hello', facts: [], draftReply: 'the draft reply', classification, initialTasks: [], activePlan: null, sources: undefined,
  onUsage: () => {},
  onProgress: (p) => log.push({ progress: p }),
  ...extra,
})

/** An onProgress that throws `err` on its nth call (the checkpoint hook runs inside the harness, so the throw propagates out of run()). */
const throwingProgress = (log: Log, err: unknown, nth = 1) => {
  let n = 0
  return (p: unknown) => {
    log.push({ progress: p })
    if (++n === nth) throw err
  }
}

const NORMALISE: Array<[RegExp, string]> = [
  [/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<ts>'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>'],
]
const snap = (value: unknown): unknown => {
  let s = JSON.stringify(value, (_k, v) => (v instanceof Set ? [...v] : v instanceof Map ? [...v] : v instanceof Error ? { error: v.name, message: v.message } : v === undefined ? '<undefined>' : v), 2)
  for (const [re, to] of NORMALISE) s = s.replace(re, to)
  return JSON.parse(s)
}

const keys = async (m: InMemoryAdapter, ks: string[]) => Object.fromEntries(await Promise.all(ks.map(async (k) => [k, summarise(await m.get(k))] as const)))

const ENV_KEYS = ['AUDIT_VERIFICATION', 'AUDIT_REVIEWER_PASS', 'AUDIT_CONTROL_STATE_GATE', 'AUDIT_EXPERIENCE_LEARNING', 'AUDIT_SEMANTIC_CONSTRAINT_CHECK', 'HARNESS_TRAJECTORY_SUPERVISOR']

describe('harness bridge differential gate (snapshots from the code before harness_turn)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    // The harness mints ids from Math.random; a fixed sequence makes them repeatable.
    let seed = 12345
    vi.spyOn(Math, 'random').mockImplementation(() => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 })
  })
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); for (const k of ENV_KEYS) delete process.env[k] })

  it('plain turn: the draft reply is the result', async () => {
    const r = rig('disabled')
    const outcome = await r.bridge.run(params(r.log))
    expect(snap({ outcome, log: r.log, after: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']) })).toMatchSnapshot()
  })

  it('one-loop proposer turn', async () => {
    const r = rig()
    const outcome = await r.bridge.run(params(r.log, { oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'proposed' }) }))
    expect(snap({ outcome, log: r.log })).toMatchSnapshot()
  })

  it('verification: an empty answer and a proper answer', async () => {
    const a = rig()
    const empty = await a.bridge.run(params(a.log, { oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: '' }) }))
    const b = rig()
    const good = await b.bridge.run(params(b.log, { userMessage: 'what is 2 + 2', oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'It is 4.' }) }))
    expect(snap({ empty, emptyLog: a.log, good, goodLog: b.log })).toMatchSnapshot()
  })

  it('a failing proposer: the failure is retried once and recorded', async () => {
    const r = rig()
    let calls = 0
    const outcome = await r.bridge.run(params(r.log, { oneLoopProposer: () => (++calls <= 1 ? { __harnessExecutionStatus: 'failed', error: 'ETIMEDOUT' } : { __harnessExecutionStatus: 'complete', output: 'second try' }) }))
    expect(snap({ calls, outcome, log: r.log })).toMatchSnapshot()
  })

  it('contradiction: a new fact against an earlier one; the layer report and the world-model notes', async () => {
    const r = rig()
    const outcome = await r.bridge.run(params(r.log, {
      userMessage: 'I do not live in Berlin',
      facts: [fact('I live in Berlin')],
      currentTurnFacts: [fact('I do not live in Berlin')],
      oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'Noted.' }),
    }))
    expect(snap({ outcome, log: r.log })).toMatchSnapshot()
  })

  it('escalation: a thrown EscalationHalt propagates and the checkpoint is gone', async () => {
    const r = rig()
    const halt = new EscalationHalt(makeSurfaceBlocker('REPEATED_FAILURE' as never, ['x'], 'summary'))
    let caught: unknown
    try { await r.bridge.run(params(r.log, { onProgress: throwingProgress(r.log, halt, 2) as never })) } catch (e) { caught = e }
    expect(snap({ caught: caught === halt, log: r.log, after: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']), attempts: await keys(r.memory, [resumeAttemptsKey('s1')]) })).toMatchSnapshot()
  })

  it('escalation with questions in ask mode keeps the checkpoint; without ask mode it does not', async () => {
    const make = () => new EscalationHalt(makeSurfaceBlocker('REPEATED_FAILURE' as never, ['x'], 'summary', [{ question: 'Which one?' } as never]))
    const a = rig()
    let ea: unknown
    try { await a.bridge.run(params(a.log, { askModeEnabled: true, onProgress: throwingProgress(a.log, make(), 2) as never })) } catch (e) { ea = e }
    const b = rig()
    let eb: unknown
    try { await b.bridge.run(params(b.log, { askModeEnabled: false, onProgress: throwingProgress(b.log, make(), 2) as never })) } catch (e) { eb = e }
    expect(snap({ askThrown: ea instanceof EscalationHalt, askLog: a.log, askKept: await keys(a.checkpoints, ['harness-checkpoint:turn:s1']), plainThrown: eb instanceof EscalationHalt, plainLog: b.log, plainKept: await keys(b.checkpoints, ['harness-checkpoint:turn:s1']) })).toMatchSnapshot()
  })

  it('an ordinary error from the proposer: rethrown by the harness or recorded, checkpoint cleaned either way', async () => {
    const r = rig()
    let caught: unknown
    let outcome: unknown
    try { outcome = await r.bridge.run(params(r.log, { onProgress: throwingProgress(r.log, new Error('boom'), 2) as never })) } catch (e) { caught = e }
    expect(snap({ caught, outcome, log: r.log, after: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']) })).toMatchSnapshot()
  })

  it('plan pacing pauses after a MEDIUM step, keeps the checkpoint; the next call resumes it and clears the counter', async () => {
    const r = rig()
    const tasks = [task('t1', 'LOW'), task('t2', 'MEDIUM', ['t1']), task('t3', 'LOW', ['t2'])]
    const proposer = () => ({ __harnessExecutionStatus: 'complete', output: 'step done' })
    const first = await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: proposer }))
    const mid = { checkpoint: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']), attempts: await keys(r.memory, [resumeAttemptsKey('s1')]) }
    const second = await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: proposer }))
    const end = { checkpoint: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']), attempts: await keys(r.memory, [resumeAttemptsKey('s1')]) }
    expect(snap({ first, mid, second, end, log: r.log })).toMatchSnapshot()
  })

  it('a crash mid-resume: the attempt counter climbs, and at the cap the checkpoint is discarded and the turn starts fresh', async () => {
    const r = rig()
    const tasks = [task('t1', 'MEDIUM'), task('t2', 'LOW', ['t1'])]
    const ok = () => ({ __harnessExecutionStatus: 'complete', output: 'step done' })
    await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: ok }))
    // Simulate a process death on each resume: the counter is incremented before resume() and the run never reaches `finally`.
    r.log.push({ marker: 'seed attempts=2' })
    await r.memory.set(resumeAttemptsKey('s1'), 2)
    const fresh = await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: ok }))
    expect(snap({ fresh, trace: r.trace, log: r.log, after: await keys(r.memory, [resumeAttemptsKey('s1')]) })).toMatchSnapshot()
  })

  it('an in-process failure on resume: the counter is incremented, then both are cleaned', async () => {
    const r = rig()
    const tasks = [task('t1', 'MEDIUM'), task('t2', 'LOW', ['t1'])]
    await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'step done' }) }))
    r.log.push({ marker: 'resume with failure' })
    let caught: unknown
    let outcome: unknown
    try { outcome = await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'again' }), onProgress: throwingProgress(r.log, new EscalationHalt(makeSurfaceBlocker('REPEATED_FAILURE' as never, [], 'x'))) as never })) } catch (e) { caught = e }
    expect(snap({ caught: caught instanceof EscalationHalt, outcome, log: r.log, after: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']), attempts: await keys(r.memory, [resumeAttemptsKey('s1')]) })).toMatchSnapshot()
  })

  it('discardPausedRun drops the checkpoint and the counter', async () => {
    const r = rig()
    const tasks = [task('t1', 'MEDIUM'), task('t2', 'LOW', ['t1'])]
    await r.bridge.run(params(r.log, { initialTasks: tasks, activePlan: plan(), oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'step done' }) }))
    await r.memory.set(resumeAttemptsKey('s1'), 1)
    r.log.push({ marker: 'discard' })
    await r.bridge.discardPausedRun('s1')
    expect(snap({ log: r.log, checkpoint: await keys(r.checkpoints, ['harness-checkpoint:turn:s1']), attempts: await keys(r.memory, [resumeAttemptsKey('s1')]) })).toMatchSnapshot()
  })

  it('harness layers switched off: verification, reviewer pass and the control-state gate skipped', async () => {
    process.env.AUDIT_VERIFICATION = '0'
    process.env.AUDIT_REVIEWER_PASS = '0'
    process.env.AUDIT_CONTROL_STATE_GATE = '0'
    const r = rig()
    const outcome = await r.bridge.run(params(r.log, { oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'answer' }) }))
    expect(snap({ outcome, log: r.log })).toMatchSnapshot()
  })

  it('experience learning on: the journal and the experience store writes', async () => {
    process.env.AUDIT_EXPERIENCE_LEARNING = '1'
    const r = rig()
    let calls = 0
    const outcome = await r.bridge.run(params(r.log, { oneLoopProposer: () => (++calls <= 1 ? { __harnessExecutionStatus: 'failed', error: 'ETIMEDOUT' } : { __harnessExecutionStatus: 'complete', output: 'ok' }) }))
    expect(snap({ outcome, log: r.log })).toMatchSnapshot()
  })

  it('shadow policy mode records the telemetry rows and the feedback on the next turn', async () => {
    const r = rig('enabled', 'shadow')
    const proposer = () => ({ __harnessExecutionStatus: 'complete', output: 'ok' })
    await r.bridge.run(params(r.log, { oneLoopProposer: proposer }))
    r.log.push({ marker: 'second turn' })
    const second = await r.bridge.run(params(r.log, { oneLoopProposer: proposer, classification: { ...classification, pushbackOnPriorTurn: true } as never }))
    expect(snap({ second, log: r.log })).toMatchSnapshot()
  })

  it('options reach the harness: the hooks the app wires are called (revision, failure switch)', async () => {
    const r = rig()
    const seen: unknown[] = []
    const outcome = await r.bridge.run(params(r.log, {
      oneLoopProposer: () => ({ __harnessExecutionStatus: 'complete', output: 'ok' }),
      onReviewConflict: (e) => seen.push({ conflict: e }),
      onFailureModeSwitch: (e) => seen.push({ switch: e }),
      tokensUsed: () => 1,
    }))
    expect(snap({ seen, outcome })).toMatchSnapshot()
  })

  it('the app\'s keys and cap are the part\'s (stored formats unchanged)', () => {
    expect(partCap).toBe(RESUME_ATTEMPT_CAP)
    expect(partKey('s1')).toBe(resumeAttemptsKey('s1'))
    expect(harnessTurnRunId('s1')).toBe('turn:s1')
  })
})
