// The order and the decisions of resolving a staged action by id after the person's yes or no: a batch confirmation first, then the staged
// record (declined: discard, say what was not run, offer the next of a chain; approved: apply, interpret, record, continue the paused loop,
// summarise a finished chain, offer the next of a chain). Shared part (parts.pending_resolution); the stores, the apply, the shell-output
// interpretation (a model call) and the result shapes are the app's, reached through ports. Pure: no node:* and no DOM imports.
import { addTokenUsage, chainSummaryReply, chainedApprovalReason, type ChainedAction } from './approval-resolution'

type Usage = { inputTokens: number; outputTokens: number; costUsd?: number }

/** What the sequencer reads of a staged record. */
export interface StagedShape {
  kind: string
  chainedFrom?: unknown
  nextPendingActionId?: string
  revertedEntryId?: string
}

/** What the sequencer reads of an applied action. */
export interface AppliedShape {
  kind: string
  nextPendingActionId?: string
  revertedEntryId?: string
}

/** What a continued tool loop came to: its final answer, or a pause the app turns into a result. */
export type LoopContinuation<Result> =
  | { kind: 'final'; content: string; build: (usage: Usage | undefined) => Result }
  | { kind: 'pause'; build: () => Result | Promise<Result> }

export interface PendingResolutionPorts<W, Rec extends StagedShape, App extends AppliedShape, Loop extends { actions?: string[] }, Batch, Result> {
  /** The stored batch confirmation of this id, if there is one. */
  batchState(id: string): Promise<Batch | undefined>
  /** Resolves it (see resolveBatchConfirmation). */
  resolveBatch(id: string, approved: boolean, state: Batch): Promise<Result>
  /** Where staged actions are kept; undefined when nothing is configured. */
  workspace(): W | undefined
  /** The debug log. */
  log(kind: 'approval_decision' | 'tool_call', sessionId: string, content: string): void
  /** The paused loop of this id, taken out of storage (it is single-use), and put back when an apply fails. */
  takeLoop(id: string): Promise<Loop | undefined>
  restoreLoop(id: string, loop: Loop): Promise<void>
  loadRecord(workspace: W, id: string): Promise<Rec | undefined>
  discard(workspace: W, id: string): Promise<void>
  appendTranscript(sessionId: string, transcriptKey: string, message: { role: 'user' | 'assistant'; content: string; actionRecord?: string[] }): Promise<unknown>
  /** Whether an earlier message of the paused loop proposed a staged tool (a decline then cannot say nothing was run). */
  earlierActionRan(loop: Loop | undefined): boolean
  declineReply(afterEarlierAction: boolean): string
  /** The prompt for the next action of a chain, or undefined. */
  chained(sessionId: string, workspace: W, nextId: string, previousOutcome: string): Promise<Result | undefined>
  /** Where the request now approved began (a chained action leaves it). */
  beginRequest(sessionId: string, chained: boolean): void
  /** Applies the staged action; the duration is that of a command. */
  apply(workspace: W, id: string): Promise<{ applied: App; durationMs?: number }>
  /** What a write, an undo or an email says it did. */
  receipt(applied: App): string
  /** The reply and the transcript text of a command's output (injection check, optional synthesis); `usage` takes the model calls' usage. */
  explainShell(applied: App, ctx: { sessionId: string; transcriptKey: string; userMessage: string; durationMs: number | undefined; continuing: boolean; usage: (u: Usage) => void }): Promise<{ reply: string; transcriptContent: string; rawResult: string; toModel?: string }>
  /** The debug-log name of the applied action. */
  describe(applied: App): string
  /** Records the applied action (and a command's output) in the ledger; the clause it wrote, if any. */
  record(applied: App): string | undefined
  /** Continues the paused loop with the action's result; undefined for no result. */
  continueLoop(loop: Loop, toolResult: string, actionsSoFar: string[], usage: (u: Usage) => void): Promise<LoopContinuation<Result> | undefined>
  /** What the whole request changed, for a finished chain. */
  chain(sessionId: string): readonly string[]
  /** The turn result of a plain finish. */
  done(reply: string, usage: Usage | undefined): Result
  /** The turn result of a decline (no usage field at all). */
  declinedDone(reply: string): Result
  /** The error reporter for a failed loop resume. */
  reportError(message: string, err: unknown): void
  /** The text logged for a result (what the action produced). */
  logged(result: string): string
}

/** Resolves one staged action by id. See the module header for the order. */
export async function resolvePendingActionOnce<W, Rec extends StagedShape, App extends AppliedShape, Loop extends { actions?: string[] }, Batch, Result>(
  ports: PendingResolutionPorts<W, Rec, App, Loop, Batch, Result>,
  input: { sessionId: string; transcriptKey: string; pendingActionId: string; approved: boolean; userMessage: string },
): Promise<Result> {
  const { sessionId, transcriptKey, pendingActionId, approved, userMessage } = input
  const decision = `${approved ? 'approved' : 'declined'} ${pendingActionId}`
  const batchState = await ports.batchState(pendingActionId)
  if (batchState) {
    ports.log('approval_decision', sessionId, decision)
    return ports.resolveBatch(pendingActionId, approved, batchState)
  }
  const workspace = ports.workspace()
  if (workspace === undefined) throw new Error('turn() received pendingActionId but none of fileTools/shellTools/actionTools are configured')
  ports.log('approval_decision', sessionId, decision)

  const loop = await ports.takeLoop(pendingActionId)

  if (!approved) {
    const record = await ports.loadRecord(workspace, pendingActionId)
    if (record?.kind === 'revert') await ports.appendTranscript(sessionId, transcriptKey, { role: 'user', content: `/undo-action ${record.revertedEntryId}` })
    await ports.discard(workspace, pendingActionId)
    ports.log('tool_call', sessionId, `${record?.kind ?? 'staged action'}(${pendingActionId}) → declined, nothing written or run`)
    const reply = ports.declineReply(Boolean(record?.chainedFrom) || ports.earlierActionRan(loop))
    await ports.appendTranscript(sessionId, transcriptKey, { role: 'assistant', content: reply, actionRecord: loop?.actions ?? [] })
    if (record?.nextPendingActionId) {
      const chained = await ports.chained(sessionId, workspace, record.nextPendingActionId, reply)
      if (chained) return chained
    }
    return ports.declinedDone(reply)
  }

  const staged = await ports.loadRecord(workspace, pendingActionId).catch(() => undefined)
  ports.beginRequest(sessionId, Boolean(staged?.chainedFrom))
  let applyResult: { applied: App; durationMs?: number }
  try {
    applyResult = await ports.apply(workspace, pendingActionId)
  } catch (err) {
    if (loop) await ports.restoreLoop(pendingActionId, loop)
    throw err
  }
  const applied = applyResult.applied

  let usage: Usage | undefined
  const accumulate = (u: Usage): void => {
    usage = addTokenUsage(usage, u)
  }
  let reply: string
  let transcriptContent: string
  let rawResult: string | undefined
  /** What a resumed loop is told, where that is not what the person or the transcript is given (an outside tool's marked result). */
  let toModel: string | undefined
  if (applied.kind === 'write' || applied.kind === 'revert' || applied.kind === 'email' || applied.kind === 'reminder') {
    reply = ports.receipt(applied)
    transcriptContent = reply
    if (applied.kind === 'revert') await ports.appendTranscript(sessionId, transcriptKey, { role: 'user', content: `/undo-action ${applied.revertedEntryId}` })
  } else {
    const shell = await ports.explainShell(applied, { sessionId, transcriptKey, userMessage, durationMs: applyResult.durationMs, continuing: Boolean(loop), usage: accumulate })
    reply = shell.reply
    transcriptContent = shell.transcriptContent
    rawResult = shell.rawResult
    toModel = shell.toModel
  }

  ports.log('tool_call', sessionId, `${ports.describe(applied)} →\n${ports.logged(rawResult ?? reply)}`)

  const thisAction = ports.record(applied)
  const actionsSoFar = [...(loop?.actions ?? []), ...(thisAction ? [thisAction] : [])]
  if (loop && applied.kind !== 'revert') {
    let continuation: LoopContinuation<Result> | undefined
    try {
      continuation = await ports.continueLoop(loop, toModel ?? (applied.kind === 'shell' ? transcriptContent : reply), actionsSoFar, accumulate)
    } catch (err) {
      ports.reportError('[resume tool loop failed]', err)
    }
    if (continuation?.kind === 'final') {
      await ports.appendTranscript(sessionId, transcriptKey, { role: 'assistant', content: continuation.content, actionRecord: actionsSoFar })
      return continuation.build(usage)
    }
    if (continuation) return continuation.build()
  }

  if (staged?.chainedFrom && !applied.nextPendingActionId && !loop && (applied.kind === 'write' || applied.kind === 'email')) {
    const chain = ports.chain(sessionId)
    if (chain.length > 1) {
      reply = chainSummaryReply(reply, chain)
      transcriptContent = reply
    }
  }
  await ports.appendTranscript(sessionId, transcriptKey, { role: 'assistant', content: transcriptContent, actionRecord: applied.kind === 'shell' || loop ? actionsSoFar : [] })
  if (applied.nextPendingActionId) {
    const chained = await ports.chained(sessionId, workspace, applied.nextPendingActionId, reply)
    if (chained) return chained
  }
  return ports.done(reply, usage)
}

export interface BatchResolutionPorts<Batch extends { sessionId: string }, Resolution, Trace, Result> {
  discard(): Promise<void>
  /** Traces the execution mode of a batch resolution. */
  traceMode(): void
  declineReply(state: Batch): string
  appendTranscript(sessionId: string, content: string): Promise<unknown>
  /** The trace measured over the probed results plus `resolutions` (the probed ones when declined). */
  trace(state: Batch, resolutions: Resolution[] | undefined): Trace
  resolveRemaining(state: Batch, usage: (u: Usage) => void): Promise<{ resolutions: Resolution[]; notAttempted: string[] }>
  synthesize(state: Batch, resolutions: Resolution[], notAttempted: string[], usage: (u: Usage) => void): Promise<string>
  declined(reply: string, trace: Trace): Result
  approved(reply: string, usage: Usage | undefined, trace: Trace): Result
}

/** Resolves a batch confirmation: declined lists only what was probed; approved resolves the rest with no re-probing. */
export async function resolveBatchConfirmation<Batch extends { sessionId: string }, Resolution, Trace, Result>(
  ports: BatchResolutionPorts<Batch, Resolution, Trace, Result>,
  state: Batch,
  approved: boolean,
): Promise<Result> {
  await ports.discard()
  ports.traceMode()
  if (!approved) {
    const reply = ports.declineReply(state)
    await ports.appendTranscript(state.sessionId, reply)
    return ports.declined(reply, ports.trace(state, undefined))
  }
  let usage: Usage | undefined
  const accumulate = (u: Usage): void => {
    usage = addTokenUsage(usage, u)
  }
  const { resolutions, notAttempted } = await ports.resolveRemaining(state, accumulate)
  const reply = await ports.synthesize(state, resolutions, notAttempted, accumulate)
  await ports.appendTranscript(state.sessionId, reply)
  return ports.approved(reply, usage, ports.trace(state, resolutions))
}

export interface ChainedApprovalPorts<N extends ChainedAction & { id: string; kind: string }, Result> {
  /** Loads the linked record and, for a write, the file as it is now. May throw (a corrupt or out-of-workspace record). */
  load(id: string): Promise<{ next: N | undefined; writePreviousContent?: string }>
  /** How a write's diff and an email body are shown. */
  show: { writeDiff(next: N, previousContent: string | undefined): string; emailBody(body: string): string; mayLeaveWorkspace?(command: string): boolean }
  log(sessionId: string, content: string): void
  reportError(message: string, err: unknown): void
  needsApproval(next: N, reason: string): Result
}

/**
 * After one staged action is resolved: the prompt for the action chained to it, led by the previous outcome. Undefined when the linked record
 * is missing, cannot be loaded or is of a kind that is never chained: a broken link must never turn the resolved action's outcome into an error.
 */
export async function loadChainedApproval<N extends ChainedAction & { id: string; kind: string }, Result>(
  ports: ChainedApprovalPorts<N, Result>,
  sessionId: string,
  nextPendingActionId: string,
  previousOutcome: string,
): Promise<Result | undefined> {
  let next: N | undefined
  let writePreviousContent: string | undefined
  try {
    const loaded = await ports.load(nextPendingActionId)
    next = loaded.next
    writePreviousContent = loaded.writePreviousContent
  } catch (err) {
    ports.reportError(`[approval] could not load the chained pending action "${nextPendingActionId}":`, err)
    return undefined
  }
  if (!next) return undefined
  const target = next
  const reason = chainedApprovalReason(previousOutcome, target, { writeDiff: () => ports.show.writeDiff(target, writePreviousContent), emailBody: ports.show.emailBody, mayLeaveWorkspace: ports.show.mayLeaveWorkspace })
  if (!reason) return undefined
  ports.log(sessionId, `${target.kind} ${target.id}: ${reason}`)
  return ports.needsApproval(target, reason)
}
