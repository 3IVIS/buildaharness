import { finishTurn, proceedTurn, type TurnStageHandlers } from './turn-sequencer'
import { routeActivePlanMode, routePlanAutoEntry, type DraftingAnswer, type SessionPort } from './turn-ports'
import { runResumeActionStage, runResumeClarificationStage, runResumePlanApprovalStage } from './turn-stages'

/** What the entry stages read of the call's options. */
export interface EntryStageOptions {
  steeringChannel?: unknown
  pendingActionId?: string
  approved?: boolean
  pendingClarificationId?: string
  planApprovalId?: string
}

/** What the entry stages read and change of the turn's working state. */
export interface EntryStageState {
  userMessage: string
  readonly options: EntryStageOptions
  readonly sessionId: string
  goalThreadId: string | undefined
}

export interface EntryStagePorts<C extends EntryStageState, R extends { status: string }> {
  session: SessionPort
  /** The goal thread the scheduler selects for this turn. Only asked when the call carries a steering channel. */
  selectGoalScope(ctx: C): Promise<string | undefined>
  /** Resumes a staged action by id (a further pause becomes a result through the app's resume options). */
  resolveAction(ctx: C, pendingActionId: string): Promise<R>
  /** The request's approvals are all applied: its goal thread is finished. */
  completeGoalThread(ctx: C): Promise<unknown>
  /** True when the staged clarification was raised while a plan was being drafted. */
  isDraftingAsk(ctx: C, id: string): Promise<boolean>
  resolveDraftingAsk(ctx: C, id: string): R | Promise<R>
  resolveAsk(ctx: C, id: string): Promise<R | { fallThrough: true; answerText: string }>
  resolvePlanApproval(ctx: C, id: string): Promise<R | { fallThrough: true }>
  /** The drafting call while plan drafting is the session's exclusive mode. */
  draftActive(ctx: C): Promise<DraftingAnswer<R>>
  /** The auto-entry into plan mode for a plan-shaped message. */
  autoEntry: {
    enabled: boolean
    planActive(ctx: C): boolean
    planShaped(ctx: C): boolean
    onEntered(ctx: C): void
    draft(ctx: C): Promise<DraftingAnswer<R>>
  }
}

/**
 * The stage functions of a turn that decide before anything is read or drafted: the goal scope, the three resumes of something staged earlier (an
 * action, a clarification, a plan approval) and the two plan-mode stages (drafting as the exclusive mode, and the automatic entry into it).
 * Each lets the turn go on or finishes it with a result; the app's stores and wording stay behind the ports.
 */
export function createEntryStages<C extends EntryStageState, R extends { status: string }>(ports: EntryStagePorts<C, R>): Pick<TurnStageHandlers<C, R>, 'goal_scope' | 'resume_action' | 'resume_clarification' | 'resume_plan_approval' | 'plan_mode' | 'plan_gate'> {
  return {
    goal_scope: async (ctx) => {
      // Only a caller that passed a steering channel (the goal tree is on) gets a scheduled thread: every other turn keeps the session-global key.
      if (ctx.options.steeringChannel) ctx.goalThreadId = await ports.selectGoalScope(ctx)
      return proceedTurn()
    },
    resume_action: (ctx) => runResumeActionStage<R>({
      pendingActionId: ctx.options.pendingActionId,
      approved: ctx.options.approved,
      resolve: (id) => ports.resolveAction(ctx, id),
      completeGoalThread: () => ports.completeGoalThread(ctx),
    }),
    resume_clarification: async (ctx) => {
      const resumed = await runResumeClarificationStage<R>({
        pendingClarificationId: ctx.options.pendingClarificationId,
        isDraftingAsk: (id) => ports.isDraftingAsk(ctx, id),
        resolveDraftingAsk: (id) => ports.resolveDraftingAsk(ctx, id),
        resolveAsk: (id) => ports.resolveAsk(ctx, id),
      })
      if (resumed.done) return finishTurn(resumed.result)
      // The validated answer becomes this turn's message and the ordinary pipeline carries on.
      if (resumed.userMessage !== undefined) ctx.userMessage = resumed.userMessage
      return proceedTurn()
    },
    resume_plan_approval: (ctx) => runResumePlanApprovalStage<R>({ planApprovalId: ctx.options.planApprovalId, resolve: (id) => ports.resolvePlanApproval(ctx, id) }),
    plan_mode: async (ctx) => {
      const drafted = await routeActivePlanMode<R>({ session: ports.session, sessionId: ctx.sessionId, threadId: ctx.goalThreadId, draft: () => ports.draftActive(ctx) })
      return drafted ? finishTurn(drafted) : proceedTurn()
    },
    plan_gate: async (ctx) => {
      const drafted = await routePlanAutoEntry<R>({
        enabled: ports.autoEntry.enabled,
        planActive: ports.autoEntry.planActive(ctx),
        planShaped: ports.autoEntry.planShaped(ctx),
        session: ports.session, sessionId: ctx.sessionId, threadId: ctx.goalThreadId,
        onEntered: () => ports.autoEntry.onEntered(ctx),
        draft: () => ports.autoEntry.draft(ctx),
      })
      return drafted ? finishTurn(drafted) : proceedTurn()
    },
  }
}
