import type { ChatMessage, TokenUsage } from '../llm-client'
import { buildNextStepContext, type NextStepContext, type NextStepGoalRecord, type NextStepSource } from './goal-next-step'
import type { ReplyAudit } from './reply-audit'
import { runReplyAuditStage, type AuditStageResult } from './reply-audit-stage'
import { correctionOptions, isAcceptedCorrection } from './turn-entry'
import { foldUsage, type RetryBudget } from './turn-guard'
import { deliverTurnResult, type DeliverableResult } from './turn-stages'

/** The turn a result is delivered for. */
export interface DeliveryCall<Opt> {
  sessionId: string
  userMessage: string
  /** The options of the call that produced the result (a correction runs under the same ones, marked as a correction). */
  options: Opt
  /** The count of memory writes when the turn started, to tell the post-turn hook whether the turn wrote any. */
  writesBefore: number
}

/** What a delivered result and the options of its call need to carry (the shared stages read exactly these). */
export type DeliveryOptions = { auditRetry?: unknown; pendingActionId?: string; onToken?: (token: string) => void }

export type DeliveryLogKind = 'note' | 'assistant_reply' | 'next_steps'

/** What the reply audit reads of a delivered turn (the app builds its own audit input from these). */
export interface DeliveryAuditInput<R> {
  sessionId: string
  userMessage: string
  flagged: R
  /** The actions the system recorded for this message. */
  recorded: readonly string[]
  /** What earlier turns of the session read. */
  earlierSourcesRead: string[]
}

export interface TurnDeliveryPorts<R extends DeliverableResult & AuditStageResult, Opt extends DeliveryOptions> {
  /** The session's record of what its turns read (the shared sources-read record fits). */
  sourcesRead: { get(sessionId: string): string[]; note(sessionId: string, sources: DeliverableResult['sources']): void }
  /** The system's own action record in a reply is the model imitating it. */
  forgedRecord: { contains(reply: string): boolean; strip(reply: string): string; notice: string }
  /** True when the reply was already logged by the reply-ready hook. */
  replyLoggedEarly(): boolean
  /** The debug log, per session. */
  log(sessionId: string, kind: DeliveryLogKind, content: string): void
  /** The line to log for a delivered turn. */
  replyLine(result: R): string
  /** True when the reply audit runs at all (read per delivery). */
  auditEnabled(): boolean
  audit: {
    budget: RetryBudget
    /** The actions recorded for the message being delivered. */
    recorded(): readonly string[]
    /** How many command outputs the audit could check (only for the clean-audit log line). */
    commandOutputCount(): number
    /** Runs the audit; the callback receives the usage of each call. */
    run(input: DeliveryAuditInput<R>, onUsage: (usage: TokenUsage) => void): Promise<ReplyAudit>
    /** Runs the one correction turn, under the options of the call marked as a correction. */
    retryTurn(nudge: string, options: Opt): Promise<R>
  }
  /** Which proposer drove the turn. */
  proposerKind(): NonNullable<R['proposerKind']>
  nextSteps: {
    enabled(): boolean
    /** One bounded model call; never throws. */
    propose(call: DeliveryCall<Opt>, result: R): Promise<{ steps: { description: string; confidence: string }[]; usage: TokenUsage[] }>
  }
  recordSpend(sessionId: string, usage: TokenUsage | undefined): Promise<unknown>
  /** The background review after a delivered ordinary turn (not called for a resume by id). */
  afterDelivered(call: DeliveryCall<Opt>, result: R): void
  traceEnd(sessionId: string, status: string): void
}

/**
 * What happens to a finished turn result, with the audit and its correction wired: the call's session, message and options are
 * threaded into every port, the flagged reply's correction runs under the options of the call marked as a correction, and the post-turn
 * hook is skipped for a resume by id. The order and the decisions are the shared `deliverTurnResult` and `runReplyAuditStage`.
 */
export function createTurnDelivery<R extends DeliverableResult & AuditStageResult, Opt extends DeliveryOptions>(ports: TurnDeliveryPorts<R, Opt>): TurnDelivery<R, Opt> {
  const deliver: TurnDelivery<R, Opt> = (result, call) => {
    const { sessionId, userMessage, options } = call
    return deliverTurnResult<R>(result, {
      earlierSourcesRead: () => ports.sourcesRead.get(sessionId),
      noteSourcesRead: (sources) => ports.sourcesRead.note(sessionId, sources),
      forgedRecord: ports.forgedRecord,
      replyLoggedEarly: () => ports.replyLoggedEarly(),
      log: {
        note: (content) => ports.log(sessionId, 'note', content),
        reply: (content) => ports.log(sessionId, 'assistant_reply', content),
        nextSteps: (content) => ports.log(sessionId, 'next_steps', content),
      },
      replyLine: (r) => ports.replyLine(r),
      auditEnabled: ports.auditEnabled(),
      audit: (flagged, { forgedRecord, earlierSourcesRead }) => {
        const recorded = ports.audit.recorded()
        return runReplyAuditStage<R>(flagged, {
          userMessage,
          recorded,
          commandOutputCount: ports.audit.commandOutputCount(),
          isCorrection: !!options.auditRetry,
          forgedRecord,
          runAudit: (onUsage) => ports.audit.run({ sessionId, userMessage, flagged, recorded, earlierSourcesRead }, onUsage),
          budget: ports.audit.budget,
          // The flagged reply was already streamed to the screen; the corrected one follows it, so mark where it starts.
          markCorrection: () => options.onToken?.('\n\n— Correcting my last answer —\n'),
          recordSpend: async (usage) => { await ports.recordSpend(sessionId, usage) },
          retryTurn: (nudge) => ports.audit.retryTurn(nudge, correctionOptions(options, sessionId)),
          // A retry that pauses for the user is a normal correction in progress: it is returned as before.
          acceptCorrection: (r) => isAcceptedCorrection(r.status),
          note: (content) => ports.log(sessionId, 'note', content),
        })
      },
      proposerKind: () => ports.proposerKind(),
      nextStepsEnabled: ports.nextSteps.enabled(),
      proposeNextSteps: (r) => ports.nextSteps.propose(call, r),
      foldUsage: foldUsage as (base: R['usage'], extra: NonNullable<R['usage']>[]) => R['usage'],
      recordSpend: (usage) => ports.recordSpend(sessionId, usage),
      afterDelivered: (r) => { if (!options.pendingActionId) ports.afterDelivered(call, r) },
      traceEnd: (status) => ports.traceEnd(sessionId, status),
    })
  }
  return deliver
}

/** What delivers a finished result for a call. */
export type TurnDelivery<R, Opt> = (result: R, call: DeliveryCall<Opt>) => Promise<R>

/** The reads behind the bigger picture the next-step proposers get. */
export interface NextStepContextPorts<G extends NextStepGoalRecord & { activeThreadId?: string | null }> {
  transcript(sessionId: string): Promise<ChatMessage[]>
  goalGraph(sessionId: string): Promise<G | null | undefined>
}

/**
 * The bigger picture both next-step proposers get: earlier conversation, the steps taken this turn, and every goal thread the session
 * tracks. Best-effort: any read failure just yields no extra context, never a failed turn. The focus thread is the one given, else the
 * one the graph marks active.
 */
export async function readNextStepContext<G extends NextStepGoalRecord & { activeThreadId?: string | null }>(
  ports: NextStepContextPorts<G>,
  sessionId: string,
  opts: { focusThreadId?: string; currentUserMessage?: string; sources?: readonly NextStepSource[] },
): Promise<NextStepContext> {
  try {
    const transcript = await ports.transcript(sessionId)
    const goalGraph = (await ports.goalGraph(sessionId)) ?? undefined
    return buildNextStepContext({
      transcript,
      currentExchange: opts.currentUserMessage === undefined ? undefined : { userMessage: opts.currentUserMessage },
      goalGraph,
      focusThreadId: opts.focusThreadId ?? goalGraph?.activeThreadId ?? undefined,
      sources: opts.sources,
    })
  } catch {
    return {}
  }
}
