import type { ControlState, ToolExecutorContext } from '@buildaharness/harness'
import type { ChatMessage } from '../llm-client'
import { moreRestrictiveControlState } from './tool-control-plane'
import { batchProbeCount, projectBatch, batchConfirmationReason, buildBatchBudgetTrace, BATCH_PROBE_ITEM_CAP, type BatchItemResolution, type BatchBudgetTrace } from './tool-batch'

/**
 * The proposer the harness drives in one-loop mode: the `toolExecutors.default` entry that, once per main-loop iteration, runs ONE
 * step of the tool loop and says to the harness what happened (`continue`, `complete` with the answer, `failed`, or a thrown
 * pause that the harness rethrows unexamined, so a pause is never taken for a tool failure). Moved from Aielia's agent loop
 * (`createHarnessProposer`, `createBatchOneLoopProposer`, `checkToolPolicy`); held by agent-loop.differential.test.ts and the
 * one-loop tests. What stays the app's, arriving as ports: the tool step itself, the wording of every note put in front of the
 * model, source weighing, how a pause is stored and what error carries it, and the batch sub-loops. Shared part (parts.harness_proposer).
 */

// ---- the gate -----------------------------------------------------------------------------------------------------------

/** A tool policy decision as the app words it. */
export interface ToolPolicyDecision {
  decision: string
  reason: string
}

/**
 * `evaluate` plus one trace event per decision. The same function answers the manual dispatch loop and a backend's own loop
 * (a gate hook outside it), so both are gated by the same policy. `evaluate` is the app's pure policy; a trace that throws is
 * the app's to guard (the gate hook around it fails open).
 */
export function tracedToolPolicy<D extends ToolPolicyDecision, E>(
  evaluate: (input: { toolName: string; riskHint: string; controlState?: ControlState }) => D,
  trace: ((event: E) => void) | undefined,
  event: (toolName: string, decision: D) => E,
): (toolName: string, riskHint: string, controlState?: ControlState) => D {
  return (toolName, riskHint, controlState) => {
    const result = evaluate({ toolName, riskHint, controlState })
    trace?.(event(toolName, result))
    return result
  }
}

// ---- the flat proposer --------------------------------------------------------------------------------------------------

/** What one step of the tool loop returned. */
export type ProposerStep<R> = { done: false; dispatchedAnyToolCall: boolean } | { done: true; result: R }

/** The turn's live state the proposer folds the harness's own control state into. */
export interface ProposerControlPlane {
  controlState: ControlState
  readonly pinNormal?: boolean
}

/** How the notes of one kind are put in front of the model. A note is recognised by its prefix. */
export interface NoteKind {
  prefix: string
}

export interface ProposerNotes {
  /** A pre-check found a conflict with something the user said earlier. */
  review: NoteKind & { message: (bodies: string[]) => string }
  /** The previous attempt failed. */
  recovery: NoteKind & { message: (bodies: string[]) => string }
  hypothesis: NoteKind & { message: (body: string) => string }
  /** The reviewer sent the last answer back: the old answer is shown first. */
  revision: NoteKind & { message: (body: string) => string }
  /** The user sent something mid-turn. */
  steering: (notes: string[]) => string
  /** The supervisor gathered evidence because the run had stalled. */
  investigation: (findings: string[]) => string
}

export interface FlatProposerPorts<R extends { kind: string; content?: string }> {
  messages: ChatMessage[]
  maxIterations: number
  /** The live state of this turn; real (the step records outcomes into it). */
  controlPlane: ProposerControlPlane
  /** Run one step of the loop over `messages`. `dispatched`: a tool call was already made this turn. */
  step: (dispatched: boolean) => Promise<ProposerStep<R>>
  /** The finished step's result, with an empty answer replaced by the fallback. */
  fallback: (result: R) => R
  notes: ProposerNotes
  /** Mid-turn steering: what the user sent that applies now. Called once per iteration, before the model call. */
  takeSteeringNotes?: () => string[]
  /** The instruction to give when the harness starts a task (once per task), if it is a plan step. */
  stepInstruction?: (taskId: string) => string | undefined
  /** Several subtasks stand for one answer: the first to finish produces it, the rest reuse it. */
  shareAnswer?: () => boolean
  /**
   * Weighs the finished answer (e.g. the reliability of its sources). A text back is a note to send once and answer again;
   * undefined: nothing more to do. The app holds its own once-per-turn state.
   */
  weighAnswer?: (content: string, toolCtx: ToolExecutorContext) => Promise<string | undefined>
  /** The loop ended in a pause or an escalation: store what is needed to resume, and return the result to carry. */
  persistPause: (result: R, iteration: number) => Promise<R>
  /** The error to throw for that pause (the harness rethrows it unexamined). */
  pauseError: (paused: R, currentTaskId: string | undefined) => Error
}

/** The proposer for one turn. State (iteration, the shared answer, the steps instructed) lives in the closure, one proposer per turn. */
export function createFlatProposer<R extends { kind: string; content?: string }>(ports: FlatProposerPorts<R>): (toolCtx: ToolExecutorContext) => Promise<unknown> {
  const { messages, notes, controlPlane } = ports
  let dispatchedAnyToolCall = false
  const instructedSteps = new Set<string>()
  let sharedOutput: string | undefined
  const servedTaskIds = new Set<string>()
  let iteration = 0
  const seenInvestigationObs = new Set<string>()
  // The last answer produced: a reviewer revision asks for a new one, so the model has to see the old one.
  let lastFinalContent: string | undefined

  const proposer = async (toolCtx: ToolExecutorContext): Promise<unknown> => {
    const sharing = ports.shareAnswer?.() === true && toolCtx.currentTaskId !== undefined
    if (sharing && sharedOutput !== undefined) {
      if (servedTaskIds.has(toolCtx.currentTaskId!)) {
        // The same task again means the answer was not accepted: ask the model afresh.
        sharedOutput = undefined
        servedTaskIds.clear()
      } else {
        servedTaskIds.add(toolCtx.currentTaskId!)
        return { __harnessExecutionStatus: 'complete', output: sharedOutput }
      }
    }

    if (iteration >= ports.maxIterations) {
      // A genuine harness-level failure, not a pause. Reset to 0 (not left at the ceiling) so a requeued retry gets a fresh
      // per-attempt budget instead of re-tripping this check on its first call.
      iteration = 0
      return {
        __harnessExecutionStatus: 'failed',
        // Not a broken tool or model call: retrying the same task under a new strategy would run the same loop again.
        __harnessFailureKind: 'exhausted',
        error: `Tool loop exceeded ${ports.maxIterations} iterations without producing a final answer.`,
      }
    }
    iteration++

    // The messages are otherwise fixed for the whole turn, so supervisor investigation findings merged into the world model
    // would never reach the model: splice any new ones in as a user turn before this iteration's call.
    const freshFindings = (toolCtx.worldModel?.observations ?? []).filter(
      (o) => o.source === 'supervisor_investigation' && !seenInvestigationObs.has(o.id),
    )
    if (freshFindings.length > 0) {
      for (const o of freshFindings) seenInvestigationObs.add(o.id)
      messages.push({ role: 'user', content: notes.investigation(freshFindings.map((o) => o.content)) })
    }

    const stepInstruction = toolCtx.currentTaskId ? ports.stepInstruction?.(toolCtx.currentTaskId) : undefined
    if (stepInstruction && toolCtx.currentTaskId && !instructedSteps.has(toolCtx.currentTaskId)) {
      instructedSteps.add(toolCtx.currentTaskId)
      messages.push({ role: 'user', content: stepInstruction })
      // The per-attempt iteration budget is per step: it otherwise counts across the whole turn.
      iteration = 1
    }

    const allNotes = ports.takeSteeringNotes?.() ?? []
    const prefixes = [notes.review.prefix, notes.recovery.prefix, notes.hypothesis.prefix, notes.revision.prefix]
    const bodies = (kind: NoteKind): string[] => allNotes.filter((n) => n.startsWith(kind.prefix)).map((n) => n.slice(kind.prefix.length))
    const steeringNotes = allNotes.filter((n) => !prefixes.some((p) => n.startsWith(p)))
    if (steeringNotes.length > 0) messages.push({ role: 'user', content: notes.steering(steeringNotes) })
    for (const body of bodies(notes.revision)) {
      if (lastFinalContent !== undefined) messages.push({ role: 'assistant', content: lastFinalContent })
      messages.push({ role: 'user', content: notes.revision.message(body) })
    }
    for (const body of bodies(notes.hypothesis)) messages.push({ role: 'user', content: notes.hypothesis.message(body) })
    const reviewBodies = bodies(notes.review)
    if (reviewBodies.length > 0) messages.push({ role: 'user', content: notes.review.message(reviewBodies) })
    const recoveryBodies = bodies(notes.recovery)
    if (recoveryBodies.length > 0) messages.push({ role: 'user', content: notes.recovery.message(recoveryBodies) })

    // Fold the harness's own live per-iteration state in as the gate's floor, taking whichever of it and the turn-local state
    // is more restrictive: an overwrite would let a fresh harness ALLOW erase a DENY this turn's own failures already earned.
    if (toolCtx.controlState && !controlPlane.pinNormal) {
      controlPlane.controlState = moreRestrictiveControlState(controlPlane.controlState, toolCtx.controlState)
    }

    const step = await ports.step(dispatchedAnyToolCall)
    if (!step.done) {
      dispatchedAnyToolCall = step.dispatchedAnyToolCall
      return { __harnessExecutionStatus: 'continue' }
    }

    let result = step.result
    if (result.kind === 'final') result = ports.fallback(result)

    if (result.kind === 'final' && ports.weighAnswer) {
      const note = await ports.weighAnswer(result.content ?? '', toolCtx)
      if (note !== undefined) {
        messages.push({ role: 'assistant', content: result.content ?? '' })
        messages.push({ role: 'user', content: note })
        return proposer(toolCtx)
      }
    }

    if (result.kind === 'final') {
      lastFinalContent = result.content
      // A plan step's answer is part of the conversation the next step continues from.
      if (stepInstruction) messages.push({ role: 'assistant', content: result.content ?? '' })
      if (sharing) {
        sharedOutput = result.content
        servedTaskIds.clear()
        servedTaskIds.add(toolCtx.currentTaskId!)
      }
      return { __harnessExecutionStatus: 'complete', output: result.content }
    }

    // The harness-driven run ends at this pause, but the approved action's result can still go back into this conversation.
    const paused = await ports.persistPause(result, iteration)
    throw ports.pauseError(paused, toolCtx.currentTaskId)
  }
  return proposer
}

// ---- the batch proposer -------------------------------------------------------------------------------------------------

export interface BatchProposerPorts<S, R extends BatchItemResolution<S>> {
  items: string[]
  userMessage: string
  /** Resolve one item in its own bounded sub-loop. */
  resolveItem: (item: string, budget: number, allItems: string[]) => Promise<R>
  /** Resolve every remaining item, calibrating each allowance on the ones before it. */
  resolveRemaining: (probed: R[], remaining: string[]) => Promise<{ resolutions: R[]; notAttempted: string[] }>
  /** The one reply from every item's findings, streamed through the app's token hook. */
  synthesize: (resolutions: R[], notAttempted: string[]) => Promise<string>
  /** The projection needs a yes: store what the confirmation round trip needs (the probed results stay intact) and return the pause's id. */
  storeConfirmation: (state: { probedResults: R[]; remainingItems: string[]; projectedTotal: number }) => Promise<string>
  /** The error to throw for a confirmation pause. */
  confirmationError: (pending: { reason: string; pendingActionId: string }) => Error
  /** Default `BATCH_PROBE_ITEM_CAP`. */
  probeItemCap?: number
}

/**
 * The batch counterpart: probe, calibrate, confirm if the projection is large, resolve the rest, synthesize, one phase per
 * main-loop iteration. Returns the proposer, the sources found (filled once the resolve phase ends) and the budget trace.
 */
export function createBatchProposer<S, R extends BatchItemResolution<S>>(ports: BatchProposerPorts<S, R>): {
  proposer: (toolCtx: ToolExecutorContext) => Promise<unknown>
  sources: S[]
  getBatchBudget: () => BatchBudgetTrace | undefined
} {
  const { items } = ports
  const probeCount = batchProbeCount(items.length)
  const probeItems = items.slice(0, probeCount)
  const remainingItems = items.slice(probeCount)
  const sources: S[] = []
  let phase: 'probe' | 'resolve' | 'synthesize' | 'done' = 'probe'
  const probeResolutions: R[] = []
  let allResolutions: R[] = []
  let notAttempted: string[] = []
  let projectedTotal = 0
  let batchBudget: BatchBudgetTrace | undefined

  const proposer = async (_toolCtx: ToolExecutorContext): Promise<unknown> => {
    if (phase === 'probe') {
      for (const item of probeItems) {
        probeResolutions.push(await ports.resolveItem(item, ports.probeItemCap ?? BATCH_PROBE_ITEM_CAP, items))
      }
      const projection = projectBatch(probeResolutions, remainingItems.length)
      projectedTotal = projection.projectedTotal
      if (projection.needsConfirmation) {
        const pendingActionId = await ports.storeConfirmation({ probedResults: probeResolutions, remainingItems, projectedTotal })
        phase = 'done'
        throw ports.confirmationError({ reason: batchConfirmationReason(projectedTotal, remainingItems.length), pendingActionId })
      }
      phase = 'resolve'
      return { __harnessExecutionStatus: 'continue' }
    }
    if (phase === 'resolve') {
      const resolved = await ports.resolveRemaining(probeResolutions, remainingItems)
      allResolutions = resolved.resolutions
      notAttempted = resolved.notAttempted
      sources.push(...allResolutions.flatMap((r) => r.sources))
      phase = 'synthesize'
      return { __harnessExecutionStatus: 'continue' }
    }
    if (phase === 'synthesize') {
      const content = await ports.synthesize(allResolutions, notAttempted)
      batchBudget = buildBatchBudgetTrace(items.length, projectedTotal, allResolutions)
      phase = 'done'
      return { __harnessExecutionStatus: 'complete', output: content }
    }
    throw new Error('Batch one-loop proposer invoked after completion')
  }
  return { proposer, sources, getBatchBudget: () => batchBudget }
}
