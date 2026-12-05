import type { TokenUsage } from '../llm-client'
import { appendNotice, attemptCorrection, foldUsage, mayRetry, sumUsage, type RetryBudget } from './turn-guard'
import { auditRetryNudge, replyAuditNotice, type ReplyAudit } from './reply-audit'

/** What the stage reads of a finished turn result, and the two fields it may change. */
export interface AuditStageResult {
  status: string
  reply?: string | null
  usage?: TokenUsage
  auditNotice?: string
}

/** The ports of the reply-audit-and-retry stage: everything the app owns (what was recorded, how a retry turn runs, the log, the spend). */
export interface ReplyAuditStagePorts<R extends AuditStageResult> {
  /** The user message of the turn. */
  userMessage: string
  /** The actions the system recorded for this message (the audit's `actions`). */
  recorded: readonly string[]
  /** How many command outputs the audit could check (only for the clean-audit log line). */
  commandOutputCount: number
  /** True when this turn is itself an audit correction. */
  isCorrection: boolean
  /** True when the reply contained a forged action record that was removed. */
  forgedRecord: boolean
  /** Runs the audit; the callback receives the usage of each call. */
  runAudit: (onUsage: (usage: TokenUsage) => void) => Promise<ReplyAudit>
  budget: RetryBudget
  /** Runs the correction turn for the nudge. */
  retryTurn: (nudge: string) => Promise<R>
  /** Whether a correction result is a finished or paused turn that may replace the flagged reply. */
  acceptCorrection: (result: R) => boolean
  /** Records the spend of the flagged turn and its audit before the retry runs. */
  recordSpend: (usage: TokenUsage | undefined) => Promise<void>
  /** A debug-log note. */
  note: (content: string) => void
  /** Marks, on the stream, where the corrected reply starts. */
  markCorrection: () => void
}

/**
 * `retried`: the correction turn replaced the flagged reply (return it as the turn's result).
 * `kept`: the flagged reply stands with the audit notice (spend already recorded; the caller closes the turn).
 * `continue`: no retry; notice and audit usage are on the result and the caller carries on as normal.
 */
export type ReplyAuditStageOutcome<R> = { kind: 'retried'; result: R } | { kind: 'kept' } | { kind: 'continue' }

/**
 * The reply-audit-and-retry stage of a turn: audit one delivered reply, add the notice, and when the finding earns it run one
 * automatic correction under a bounded budget. A correction that throws or does not finish never replaces the delivered reply.
 */
export async function runReplyAuditStage<R extends AuditStageResult>(result: R, ports: ReplyAuditStagePorts<R>): Promise<ReplyAuditStageOutcome<R>> {
  const auditUsage: TokenUsage[] = []
  const audit = await ports.runAudit((u) => auditUsage.push(u))
  // Only the system writes the action record, so a model that wrote one into a turn that recorded no action presented work nothing produced.
  if (ports.forgedRecord && ports.recorded.length === 0) audit.claimsUnrecordedWork = true
  const notice = replyAuditNotice(audit, [...ports.recorded])
  if (!notice) ports.note(`reply audit: clean (recorded ${ports.recorded.length} action(s), ${ports.commandOutputCount} command output(s) checked)`)
  // A correction that is itself an announcement or a non-answer earns one further attempt; any other finding on a retry is final.
  const may = mayRetry({ isCorrection: ports.isCorrection, retryAgain: !!(audit.promisesWorkNotDone || audit.nonAnswer), remaining: ports.budget.remaining() })
  const nudge = !may ? undefined : auditRetryNudge(audit, [...ports.recorded], ports.userMessage)
  if (nudge) {
    ports.budget.take()
    ports.note(`reply audit: ${notice ?? 'flagged'} — retrying once with a nudge`)
    await ports.recordSpend(sumUsage([result.usage, ...auditUsage]))
    ports.markCorrection()
    const retried = await attemptCorrection(
      () => ports.retryTurn(nudge),
      ports.acceptCorrection,
      {
        onThrew: (err) => ports.note(`the audit retry failed (${err instanceof Error ? err.message : String(err)}); keeping the flagged reply with the audit notice`),
        onUnfinished: (r) => ports.note(`the audit retry did not complete (${r.status}); keeping the flagged reply with the audit notice`),
      },
    )
    if (retried) return { kind: 'retried', result: retried }
    if (notice) {
      result.auditNotice = appendNotice(result.auditNotice, notice)
      ports.note(`reply audit: ${notice}`)
    }
    return { kind: 'kept' }
  }
  if (notice) {
    result.auditNotice = appendNotice(result.auditNotice, notice)
    ports.note(`reply audit: ${notice}`)
  }
  if (auditUsage.length > 0) result.usage = foldUsage(result.usage, auditUsage)
  return { kind: 'continue' }
}
