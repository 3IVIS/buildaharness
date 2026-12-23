// Durable runs: what a flow run has done and where it is, kept in a storage adapter the caller supplies, so that another
// process can carry it on. An approval is never stored: a resumed run asks again, or is handed the answer by its caller.
//
// A node is recorded as started before it runs and as done (with the state it left) after. A node found started on
// resume may or may not have had its effects, so unless running it again is harmless the caller has to say what to do.
//
// One resumer at a time: the storage adapter has no atomic claim, so without the `claim` port two processes resuming one
// run would both run it.
import type { BudgetData } from '@buildaharness/harness'
import type { MemoryAdapter } from './memory/adapter'
import { FlowExecutionError } from './errors'
import { FlowState } from './state'
import type { StateSchema } from './spec/schema'

export interface FlowCheckpointing {
  store: MemoryAdapter
  runId: string
  /**
   * Takes the run for this process before anything is read or run, atomically across processes (a lock file, a database
   * row). Returns the way to give it back, or null when another holds it. Without it only this process is guarded.
   */
  claim?: (runId: string) => Promise<(() => void | Promise<void>) | null>
}

/** A breakpoint a stored run is stopped at. */
export interface PausedBreakpoint {
  /** The node id, after the ids of the subgraph nodes it is inside, joined by '/'. */
  path: string
  prompt: string
  resumeSchema: object
}

/**
 * starting: the node's own work has not begun (a registered node before its body).
 * awaiting_approval: a person is being asked; nothing has been done.
 * running: the node's work had begun.
 */
export type NodePhase = 'starting' | 'awaiting_approval' | 'running'

export interface NodeMark {
  phase: NodePhase
  /** The node's work has begun at some time, even if a later attempt has not got that far. */
  ran?: boolean
  /** When the node was first entered; a breakpoint's timeout counts from here across restarts. */
  since: number
}

/** What to do about a node that was interrupted while its effects may have been under way. */
export type InterruptedDecision =
  | { action: 'rerun' }
  /** Take it as done, with the state it would have written. It is not run. */
  | { action: 'completed'; stateUpdate?: Record<string, unknown> }

/** One line of execution: the main one, a parallel branch, or the inside of a subgraph. */
export interface Frame {
  /** The node being run or about to run; null past the end. */
  next: string | null
  state: FlowState
  /** Set while `next` is being run. */
  at?: NodeMark
  /** The branches of the fork at `next`. */
  branches?: Frame[]
  /** The branch states the join at `next` is to combine. */
  joinInputs?: Record<string, unknown>[]
  /** The run inside the subgraph node at `next`. */
  sub?: Frame
  /** The flow of this frame reached its output. */
  done?: boolean
  /** How often each node has run, held by the main frame and by each subgraph's. */
  runs?: Record<string, number>
  /** Not stored: what the caller decided about this interrupted node. */
  decision?: InterruptedDecision
  /** Not stored: the caller's answer to the breakpoint at `next`. */
  answer?: { payload: unknown }
}

export type FrameData = Omit<Frame, 'state' | 'branches' | 'sub' | 'decision' | 'answer'> & {
  state: Record<string, unknown>
  branches?: FrameData[]
  sub?: FrameData
}

/** What the flow was made of when the run started; a difference refuses the resume. */
export interface FlowFingerprint {
  flow: string
  subflows: Record<string, string>
  /** Registered node declarations by `id@version`. */
  nodes: Record<string, string>
}

/** paused: stopped at one or more breakpoints until the caller answers. */
export type FlowRunStatus = 'running' | 'paused' | 'failed' | 'completed'

export interface FlowRunRecord {
  version: 1
  runId: string
  flowId: string
  fingerprint: FlowFingerprint
  status: FlowRunStatus
  error?: string
  /** Set while the status is 'paused'. */
  paused?: PausedBreakpoint[]
  processConceptId: string | null
  /** What the run's budget had spent when this was stored. */
  budget?: BudgetData
  root: FrameData
}

export class FlowResumeError extends FlowExecutionError {
  constructor(message: string, nodeId = 'checkpoint') {
    super({ nodeId, message })
    this.name = 'FlowResumeError'
  }
}

export interface InterruptedNode {
  /** The node id, after the ids of the subgraph nodes it is inside, joined by '/'. */
  path: string
  phase: NodePhase
  since: number
}

export class FlowInterruptedError extends FlowResumeError {
  constructor(readonly interrupted: InterruptedNode[]) {
    super(
      `The run stopped while ${interrupted.map((n) => `"${n.path}"`).join(', ')} may have been having its effects, so it is not run again by itself. ` +
        `Check what was done, then resume with { interrupted: { "${interrupted[0]!.path}": { action: "rerun" } } } or { action: "completed", stateUpdate }.`,
      interrupted[0]!.path,
    )
    this.name = 'FlowInterruptedError'
  }
}

/** Not a failure: the run is stored, and `resumeRun` with `answers` carries it on. */
export class FlowPausedError extends FlowExecutionError {
  constructor(readonly paused: PausedBreakpoint[]) {
    super({ nodeId: paused[0]!.path, message: `The run is waiting at ${paused.map((p) => `"${p.path}"`).join(', ')}` })
    this.name = 'FlowPausedError'
  }
}

export function freezeFrame(frame: Frame): FrameData {
  const { state, branches, sub, decision: _, answer: _answer, ...rest } = frame
  return {
    ...rest,
    ...(rest.runs ? { runs: { ...rest.runs } } : {}),
    state: state.toJSON(),
    ...(branches ? { branches: branches.map(freezeFrame) } : {}),
    ...(sub ? { sub: freezeFrame(sub) } : {}),
  }
}

export function thawFrame(data: FrameData, schema?: StateSchema): Frame {
  const { state, branches, sub, ...rest } = data
  return {
    ...rest,
    state: FlowState.fromJSON(state, schema),
    ...(branches ? { branches: branches.map((b) => thawFrame(b, schema)) } : {}),
    ...(sub ? { sub: thawFrame(sub, schema) } : {}),
  }
}

// Two slots written in turn: a write torn by a dying process leaves the one before it readable. A torn "done" record
// therefore reads as "started", which is not run again unasked.
const slots = (runId: string) => [`flowrun:${runId}:0`, `flowrun:${runId}:1`]

interface Slot {
  seq: number
  record: FlowRunRecord
}

async function readSlots(store: MemoryAdapter, runId: string): Promise<Slot | undefined> {
  const found = (await Promise.all(slots(runId).map((key) => store.get(key)))) as (Slot | undefined)[]
  return found.filter((s): s is Slot => !!s && typeof s.seq === 'number' && !!s.record).sort((a, b) => b.seq - a.seq)[0]
}

/** The stored record of a run, for a surface to list what is waiting. */
export async function loadFlowRun(store: MemoryAdapter, runId: string): Promise<FlowRunRecord | undefined> {
  return (await readSlots(store, runId))?.record
}

/** Puts other values in place of state a stopped run holds, such as a draft a person has corrected before it is sent. */
export async function reviseFlowState(store: MemoryAdapter, runId: string, changes: Record<string, unknown>): Promise<void> {
  const slot = await readSlots(store, runId)
  if (!slot) throw new FlowResumeError(`There is no stored run "${runId}"`)
  const seq = slot.seq + 1
  const record = { ...slot.record, root: { ...slot.record.root, state: { ...slot.record.root.state, ...changes } } }
  await store.set(slots(runId)[seq % 2]!, { seq, record }, 'upsert')
}

export async function deleteFlowRun(store: MemoryAdapter, runId: string): Promise<void> {
  for (const key of slots(runId)) await store.delete(key)
}

/** The nodes a stored run was in the middle of. */
export function pendingNodes(record: FlowRunRecord): InterruptedNode[] {
  if (record.status === 'completed') return []
  return framesInProgress(record.root).map(({ path, frame }) => ({ path, phase: frame.at!.phase, since: frame.at!.since }))
}

type Walkable<F> = { next: string | null; at?: NodeMark; branches?: F[]; sub?: F; done?: boolean }

/** The innermost frames that are inside a node, with that node's path. */
export function framesInProgress<F extends Walkable<F>>(frame: F, prefix = ''): { path: string; prefix: string; frame: F }[] {
  if (frame.branches) return frame.branches.flatMap((branch) => framesInProgress(branch, prefix))
  // a subgraph whose own flow is part-way through is entered again; what it was in the middle of is inside
  if (frame.sub && !frame.sub.done) return framesInProgress(frame.sub, `${prefix}${frame.next}/`)
  return frame.at && frame.next !== null ? [{ path: `${prefix}${frame.next}`, prefix, frame }] : []
}

/** Writes a run's record, one write at a time and in order. */
export class Recorder {
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false

  private constructor(
    private readonly checkpoint: FlowCheckpointing,
    readonly record: Omit<FlowRunRecord, 'root'>,
    readonly root: Frame,
    private seq: number,
  ) {}

  static async create(checkpoint: FlowCheckpointing, record: Omit<FlowRunRecord, 'root'>, root: Frame): Promise<Recorder> {
    if (await readSlots(checkpoint.store, checkpoint.runId)) {
      throw new FlowResumeError(`A run "${checkpoint.runId}" is already stored: resume it, or delete it first`)
    }
    const recorder = new Recorder(checkpoint, record, root, 0)
    await recorder.save()
    return recorder
  }

  static async open(checkpoint: FlowCheckpointing, schema?: StateSchema): Promise<Recorder> {
    const slot = await readSlots(checkpoint.store, checkpoint.runId)
    if (!slot) throw new FlowResumeError(`There is no stored run "${checkpoint.runId}"`)
    if (slot.record.version !== 1) throw new FlowResumeError(`Run "${checkpoint.runId}" was stored in a format this version cannot read`)
    const { root, ...record } = slot.record
    return new Recorder(checkpoint, record, thawFrame(root, schema), slot.seq)
  }

  /** The run is over here. A branch still working must not write over what a later resume stores. */
  close(): void {
    this.closed = true
  }

  save(): Promise<void> {
    if (this.closed) return Promise.reject(new FlowResumeError(`Run "${this.checkpoint.runId}" has ended here; nothing more is stored for it`))
    // taken now: a branch running alongside may move on before the write happens
    const record: FlowRunRecord = { ...this.record, root: freezeFrame(this.root) }
    const seq = ++this.seq
    const write = this.queue.then(() => this.checkpoint.store.set(slots(this.checkpoint.runId)[seq % 2]!, { seq, record }, 'upsert'))
    this.queue = write.catch(() => {})
    return write
  }
}

/** Sorted-key JSON, so that equal values give equal text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )
}
