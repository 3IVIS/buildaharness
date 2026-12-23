// One run of an ordered list of steps, on FlowRuntime: a step may be skipped by an earlier yes/no answer, a step that
// acts on named targets waits for a person unless the host says those are allowed, and the run is stored so that
// another process carries it on. A step that was interrupted while acting is never repeated by itself.
//
// The host gives the steps as registered nodes (NodeHost): which may safely run again is each node's own `rerunSafe`.
import { canonicalJson, sha256Hex } from './canonical'
import { clipWithNote } from './turn-context'
import { FlowRuntime } from '../runtime'
import { createExecutionContext } from '../context'
import type { NodeHost } from '../node-host'
import { loadFlowRun, pendingNodes, FlowPausedError, FlowInterruptedError, type FlowCheckpointing, reviseFlowState, type FlowRunRecord } from '../checkpoint'
import { AbortedError, HITLTimeoutError } from '../errors'
import { BudgetExceededError, type BudgetMeter } from '../budget'
import type { MemoryAdapter } from '../memory/adapter'
import type { ILLMClient } from '../llm-client'
import type { NodeTrace } from '../trace'

export interface RunStep {
  id: string
  /** The registered node that does the step. */
  node: string
  version?: number
  config?: Record<string, unknown>
  /** Outputs of earlier steps given to this one, under the names the node reads. */
  inputs?: { name: string; from: string }[]
  /** The step runs only when that earlier step's output has `yes: true`. */
  onlyIf?: string
  /** Set for a step that acts on the outside: who or what it acts on. It waits for a yes unless `allowed`. */
  targets?: string[]
}

export interface StepRunPlan {
  id: string
  /** A run started at one revision is not carried on at another. */
  revision: number
  steps: RunStep[]
}

export type RunStepState = 'pending' | 'running' | 'waiting_for_approval' | 'done' | 'failed' | 'skipped'

export interface StepRecord {
  stepId: string
  state: RunStepState
  /** Clipped. */
  input?: string
  output?: string
  ms?: number
  costUsd?: number
}

export interface WaitingStep {
  stepId: string
  targets: string[]
  /** What the step will be given, whole. */
  content: Record<string, unknown>
  /** Give it back to approve: it covers the revision, the targets, the parameters and the content. */
  fingerprint: string
  since: number
}

export interface StepRunOutcome {
  state: 'waiting_for_approval' | 'done' | 'failed' | 'stopped'
  reason?: string
  /** A step that acts on targets may have done so and was not confirmed; the run is not carried on. */
  maybeSent?: boolean
  waiting?: WaitingStep
  steps: StepRecord[]
}

export interface StepRunPorts {
  nodes: NodeHost
  store: MemoryAdapter
  /** The lock between processes; without it only this process is guarded. */
  claim?: FlowCheckpointing['claim']
  /** Asked when the run reaches the step, so a withdrawn allowance holds at once. Default: always ask. */
  allowed?: (step: RunStep) => boolean
  llmClient?: ILLMClient
  budget?: BudgetMeter
  signal?: AbortSignal
  now?: () => number
}

export interface AdvanceOptions {
  approve?: { stepId: string; fingerprint: string }
  /** The records of the last call, to keep the time and cost of steps that ran in an earlier process. */
  previous?: readonly StepRecord[]
  approvalSeconds?: number
  clip?: number
}

const APPROVAL_SECONDS = 7 * 24 * 3600

const noModel: ILLMClient = {
  async *callChat() {
    throw new Error('no model client was given to this run')
  },
  callChatSync: async () => { throw new Error('no model client was given to this run') },
  callChatStructured: async () => { throw new Error('no model client was given to this run') },
}

// flow ids are kebab-case; the run id keeps plans apart, this one keeps revisions apart
const flowId = (plan: StepRunPlan) => `run-${plan.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}-r${plan.revision}`.replace(/--+/g, '-')

/** The flow a plan runs as. Step i is node `s<i>`; `if<i>` is its guard, `gate<i>` and `ask<i>` its approval. */
export function stepRunFlow(plan: StepRunPlan, approvalSeconds = APPROVAL_SECONDS) {
  const at = new Map(plan.steps.map((s, i) => [s.id, i]))
  const index = (id: string) => {
    const i = at.get(id)
    if (i === undefined) throw new Error(`there is no step ${id}`)
    return i
  }
  const entry = (i: number) => {
    const step = plan.steps[i]
    return !step ? 'output' : step.onlyIf !== undefined ? `if${i}` : step.targets ? `gate${i}` : `s${i}`
  }
  const nodes: Record<string, unknown>[] = [{ id: 'input', type: 'input' }]
  const edges: { type: 'direct'; from: string; to: string }[] = [{ type: 'direct', from: 'input', to: entry(0) }]
  const edge = (from: string, to: string) => edges.push({ type: 'direct', from, to })
  plan.steps.forEach((step, i) => {
    const body = step.targets ? `gate${i}` : `s${i}`
    if (step.onlyIf !== undefined) {
      const condition = { type: 'expr', expr: `$.state.s${index(step.onlyIf)}.yes == true` }
      nodes.push({ id: `if${i}`, type: 'condition', branches: [{ condition, target: body }], default_target: entry(i + 1) })
      edge(`if${i}`, body)
      edge(`if${i}`, entry(i + 1))
    }
    if (step.targets) {
      nodes.push({ id: `gate${i}`, type: 'condition', branches: [{ condition: { type: 'fn_ref', fn_ref: `allowed${i}` }, target: `s${i}` }], default_target: `ask${i}` })
      nodes.push({ id: `ask${i}`, type: 'hitl_breakpoint', prompt: `Approve step ${i + 1}?`, timeout_seconds: approvalSeconds, on_timeout: 'raise' })
      edge(`gate${i}`, `s${i}`)
      edge(`gate${i}`, `ask${i}`)
      edge(`ask${i}`, `s${i}`)
    }
    nodes.push({
      id: `s${i}`,
      type: 'registered_node',
      node_id: step.node,
      node_version: step.version ?? 1,
      config: step.config ?? {},
      input_map: Object.fromEntries((step.inputs ?? []).map((input) => [input.name, `$.state.s${index(input.from)}`])),
    })
    edge(`s${i}`, entry(i + 1))
  })
  nodes.push({ id: 'output', type: 'output' })
  return { spec_version: '1.0.0', id: flowId(plan), nodes, edges }
}

/** The step a flow node belongs to. */
const stepOf = (nodeId: string | null): number | undefined => {
  const found = /^(?:s|if|gate|ask)(\d+)$/.exec(nodeId ?? '')
  return found ? Number(found[1]) : undefined
}

const contentOf = (plan: StepRunPlan, record: FlowRunRecord, step: RunStep): Record<string, unknown> => {
  const found: Record<string, unknown> = {}
  for (const input of step.inputs ?? []) {
    const value = record.root.state[`s${plan.steps.findIndex((s) => s.id === input.from)}`]
    if (value !== undefined) found[input.name] = value
  }
  return found
}

async function waitingAt(plan: StepRunPlan, record: FlowRunRecord): Promise<WaitingStep | undefined> {
  const next = record.root.next
  // not there until the run has marked the breakpoint as reached
  if (!next?.startsWith('ask') || !record.root.at) return undefined
  const step = plan.steps[stepOf(next)!]!
  const content = contentOf(plan, record, step)
  const targets = step.targets ?? []
  const fingerprint = await sha256Hex(canonicalJson({ flow: record.flowId, stepId: step.id, node: step.node, config: step.config ?? {}, targets, content }))
  return { stepId: step.id, targets, content, fingerprint, since: record.root.at.since }
}

function records(plan: StepRunPlan, record: FlowRunRecord | undefined, state: StepRunOutcome['state'], traces: NodeTrace[], options: AdvanceOptions): StepRecord[] {
  const clip = options.clip ?? 2000
  const text = (value: unknown) => clipWithNote(typeof value === 'string' ? value : JSON.stringify(value), clip)
  const position = record?.root.done || record?.status === 'completed' ? plan.steps.length : (stepOf(record?.root.next ?? null) ?? 0)
  return plan.steps.map((step, i) => {
    const before = options.previous?.find((p) => p.stepId === step.id)
    const output = record?.root.state[`s${i}`]
    const content = record ? contentOf(plan, record, step) : {}
    let is: RunStepState = i < position ? 'skipped' : 'pending'
    if (output !== undefined) is = 'done'
    else if (i === position && state === 'waiting_for_approval') is = 'waiting_for_approval'
    else if (i === position && record?.root.at) is = state === 'failed' || state === 'stopped' ? 'failed' : 'running'
    const ran = traces.filter((t) => t.nodeId === `s${i}`)
    const ms = ran.length ? ran.reduce((sum, t) => sum + t.durationMs, 0) : before?.ms
    const costUsd = ran.length ? ran.reduce((sum, t) => sum + t.costUsd, 0) : before?.costUsd
    return {
      stepId: step.id,
      state: is,
      ...(Object.keys(content).length && is !== 'skipped' && is !== 'pending' ? { input: text(content) } : {}),
      ...(output !== undefined ? { output: text(output) } : {}),
      ...(ms !== undefined ? { ms } : {}),
      ...(costUsd !== undefined ? { costUsd } : {}),
    }
  })
}

// by name too: a step from another entry point or copy of this package throws its own class
const notApplied = (cause: unknown): boolean => cause instanceof Error && cause.name === 'NotAppliedError'

const reasonOf = (error: unknown): string => {
  const cause = (error as { cause?: unknown }).cause
  const message = error instanceof Error ? error.message : String(error)
  return cause instanceof Error ? `${message}: ${cause.message}` : message
}

/**
 * Starts the run `runId`, or carries it on from what is stored, until it ends or waits for a yes. Calling it again is
 * safe: a finished, failed or waiting run is only reported.
 */
export async function advanceStepRun(plan: StepRunPlan, runId: string, ports: StepRunPorts, options: AdvanceOptions = {}): Promise<StepRunOutcome> {
  const approvalSeconds = options.approvalSeconds ?? APPROVAL_SECONDS
  const flow = stepRunFlow(plan, approvalSeconds)
  const now = ports.now ?? Date.now
  const traces: NodeTrace[] = []
  const load = () => loadFlowRun(ports.store, runId)

  const outcome = async (state: StepRunOutcome['state'], extra: Partial<StepRunOutcome> = {}): Promise<StepRunOutcome> => {
    const record = await load()
    return { state, ...extra, steps: records(plan, record, state, traces, options) }
  }
  const acting = (path: string) => path.startsWith('s') && !!plan.steps[stepOf(path) ?? -1]?.targets

  const stored = await load()
  if (stored && stored.flowId !== flow.id) return outcome('stopped', { reason: 'what was to run has changed since this run started' })
  if (stored?.status === 'completed') return outcome('done')
  if (stored?.status === 'failed') {
    const maybeSent = pendingNodes(stored).some((n) => acting(n.path))
    return outcome('failed', { reason: stored.error, ...(maybeSent && { maybeSent }) })
  }

  const waiting = stored && (await waitingAt(plan, stored))
  let answers: Record<string, unknown> | undefined
  if (waiting) {
    if (now() - waiting.since >= approvalSeconds * 1000) return outcome('stopped', { reason: 'the approval expired' })
    const yes = options.approve
    if (yes && yes.stepId === waiting.stepId && yes.fingerprint === waiting.fingerprint) answers = { [stored.root.next!]: { approved: true } }
    else if (stored.status === 'paused') return outcome('waiting_for_approval', { waiting, ...(yes && { reason: 'that is not what is waiting' }) })
  } else if (options.approve && stored?.status !== 'running') {
    // a run that died before it got to ask goes on and asks; anything else has nothing to approve
    return outcome(stored ? 'failed' : 'stopped', { reason: 'nothing is waiting for approval' })
  }

  const context = createExecutionContext({
    llmClient: ports.llmClient ?? noModel,
    nodes: ports.nodes,
    checkpoint: { store: ports.store, runId, ...(ports.claim && { claim: ports.claim }) },
    breakpoints: 'suspend',
    functions: new Map(plan.steps.map((step, i) => [`allowed${i}`, (() => !!step.targets?.length && !!ports.allowed?.(step)) as never])),
    budget: ports.budget,
    trace: { record: (t) => void traces.push(t) },
  })
  const abort = () => context.abortController.abort()
  if (ports.signal?.aborted) abort()
  ports.signal?.addEventListener('abort', abort)

  try {
    const runtime = new FlowRuntime()
    if (stored) await runtime.resumeRun(flow, context, { answers })
    else await runtime.execute(flow, {}, context)
    return await outcome('done')
  } catch (error) {
    if (error instanceof FlowPausedError) return await outcome('waiting_for_approval', { waiting: await waitingAt(plan, (await load())!) })
    if (error instanceof FlowInterruptedError) {
      const maybeSent = error.interrupted.some((n) => acting(n.path))
      return await outcome('failed', { reason: maybeSent ? 'it stopped while acting, so it may have been done' : 'it stopped part way through a step that is not repeated', ...(maybeSent && { maybeSent }) })
    }
    const record = await load()
    const unsure = !!record && pendingNodes(record).some((n) => acting(n.path)) && !notApplied((error as { cause?: unknown }).cause)
    const stopped = error instanceof AbortedError || error instanceof HITLTimeoutError || error instanceof BudgetExceededError
    return await outcome(stopped ? 'stopped' : 'failed', { reason: reasonOf(error), ...(unsure && { maybeSent: true }) })
  } finally {
    ports.signal?.removeEventListener('abort', abort)
  }
}

/**
 * Replaces what one input of the waiting step will be given: the person's own correction. It returns what now waits,
 * with a new fingerprint, so the changed content still needs its own yes. Undefined when what was shown (`shown`) is
 * not what waits. The caller keeps the run from being advanced meanwhile.
 */
export async function editWaitingStep(
  plan: StepRunPlan,
  runId: string,
  store: MemoryAdapter,
  shown: { stepId: string; fingerprint: string },
  change: { input: string; value: unknown },
): Promise<WaitingStep | undefined> {
  const record = await loadFlowRun(store, runId)
  if (!record || record.status !== 'paused' || record.flowId !== stepRunFlow(plan).id) return undefined
  const waiting = await waitingAt(plan, record)
  if (!waiting || waiting.stepId !== shown.stepId || waiting.fingerprint !== shown.fingerprint) return undefined
  const from = plan.steps.find((s) => s.id === waiting.stepId)?.inputs?.find((i) => i.name === change.input)?.from
  const index = plan.steps.findIndex((s) => s.id === from)
  if (index < 0) return undefined
  await reviseFlowState(store, runId, { [`s${index}`]: change.value })
  return waitingAt(plan, (await loadFlowRun(store, runId))!)
}

/** A short code for what is waiting, for a person to type back: it changes when what would be done changes. */
export const approvalCode = (waiting: Pick<WaitingStep, 'fingerprint'>): string => waiting.fingerprint.slice(0, 10)
