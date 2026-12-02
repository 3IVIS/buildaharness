import type { ILLMClient, MemoryAdapter, TokenUsage, FsBackend } from '@buildaharness/runtime'
import {
  applyPendingAction,
  discardPendingAction,
  loadPendingAction,
  type FileToolsContext,
} from './file-tools.js'
import type { ShellToolsContext } from './shell-tools.js'
import { commandLooksLikeNetworkRequest } from './shell-tools.js'
import type { ActionToolsContext } from './action-tools.js'
import { wrapUntrusted, withInjectionWarning } from '@buildaharness/runtime'
import { detectInjectionLikelyWithLLM } from './trust-tagging.js'
import type { AssistantTurnResult } from './assistant-types.js'
import type { AssistantSession } from './assistant-session.js'
import type { AgentLoop, BatchPendingState, ToolLoopPendingState, ToolLoopResult } from './agent-loop.js'
import { buildBatchBudgetTrace, looksLikeUnparsedToolCall, toolLoopPendingKey } from './agent-loop.js'
import type { AssistantToolStep } from './tool-step.js'
import type { AssistantTrace } from './assistant-types.js'
import { classifyAndTraceExecutionMode } from './execution-mode.js'
import type { TraceEvent } from './trace-events.js'
import { SYNTHESIS_SYSTEM_PROMPT } from './system-prompt.js'
import type { DebugLogEntry } from './debug-log.js'
import { readCurrentFileContent } from './file-tools.js'
import { formatWriteDiff, previewContent } from './diff-format.js'

/**
 * Optional hooks for resuming a staged action that a flat tool loop paused on (see
 * AgentLoop.resumeToolLoop): the live token/tool-step callbacks of the turn being resumed, and how
 * to turn a *further* pause (another approval, or an escalation) into the turn result — the caller
 * owns that because auto-approve modes live there, not here.
 */
export interface ResumeOptions {
  onToken?: (token: string) => void
  onToolStep?: (step: AssistantToolStep) => void
  handleLoopPause?: (result: Extract<ToolLoopResult, { kind: 'needs_approval' | 'escalated' }>) => Promise<AssistantTurnResult>
}

/** How many prior transcript messages the fallback synthesis call sees. */
const SYNTHESIS_HISTORY_MESSAGES = 20

/** How many diff lines of one write the reply audit is shown. */
const AUDIT_DIFF_MAX_LINES = 14

/** One short clause for an applied action, for the turn's action record. */
function describeAppliedAction(applied: { kind: string; path?: string; command?: string; to?: string; subject?: string; execution?: { exitCode?: number | null } }): string | undefined {
  if (applied.kind === 'write') return `wrote ${applied.path}`
  if (applied.kind === 'shell') return `ran \`${applied.command}\` (exit code ${applied.execution?.exitCode ?? 'n/a'})`
  if (applied.kind === 'email') return `sent an email to ${applied.to} ("${applied.subject}")`
  return undefined
}

import { scopeOfPendingAction as scopeOfRecord, type ApprovalScope } from './approval-memory.js'
export { actionRecordSuffix } from './action-record.js'

const STAGED_TOOL_NAMES = new Set(['write_file', 'run_shell_command', 'send_email'])

/**
 * Owns the "approval-by-ID" pattern: a staged write/shell/revert/batch-research action resolved
 * by ID, never re-derived from a second LLM call (see T4 of the file-tools plan). Split out in
 * Phase 4d of the architecture remediation plan — do not change this behavior when relocating it,
 * only where the code lives.
 */
export class ActionApprovalService {
  constructor(
    private readonly memory: MemoryAdapter,
    private readonly llmClient: ILLMClient,
    private readonly model: () => string | undefined,
    private readonly fileTools: FileToolsContext | undefined,
    private readonly shellTools: ShellToolsContext | undefined,
    private readonly actionTools: ActionToolsContext | undefined,
    private readonly session: AssistantSession,
    private readonly agentLoop: AgentLoop,
    private readonly onTrace: ((event: TraceEvent) => void) | undefined,
    private readonly onDebugLog: ((entry: DebugLogEntry) => void) | undefined,
  ) {}

  /** Every write, command and email carried out through an approval, in order (a turn's slice is what the system recorded for it). */
  readonly appliedActions: string[] = []
  /** Parallel to appliedActions (same indices): for a write, the lines it changed as a short diff, so the reply audit can tell whether a reply's account of the file is true (W1); the same clause as appliedActions for every other kind. */
  readonly appliedActionDetails: string[] = []
  /** The command and the start/end of the output of each shell command run through an approval (for the reply audit). */
  readonly recentCommandOutputs: { command: string; output: string }[] = []
  /** Sessions in which a command got the network-containment refusal. */
  private readonly networkDeniedSessions = new Set<string>()
  /** Per session: where in appliedActions the actions of the request now being approved begin (see resolvePendingActionOnce). */
  private readonly chainStartBySession = new Map<string, number>()
  /** Pending-action ids currently being resolved (see resolvePendingAction). */
  private readonly inFlightResolutions = new Set<string>()
  networkDenied(sessionId: string): boolean {
    return this.networkDeniedSessions.has(sessionId)
  }

  /** What "don't ask again" would cover for this staged action (approval-memory.ts), read from the staged record; undefined when unknown or never remembered. */
  async scopeOfPendingAction(pendingActionId: string): Promise<ApprovalScope | undefined> {
    const backend = this.fileTools?.backend ?? this.shellTools?.backend ?? this.actionTools?.backend
    const root = this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot
    if (!backend || !root) return undefined
    return scopeOfRecord(await loadPendingAction(backend, root, pendingActionId).catch(() => undefined))
  }

  /** Resumes a staged action by ID instead of re-deriving *what to run* from a second LLM call — see T4 of the file-tools plan. `userMessage` is only used to synthesize an answer from a shell command's real output (see below); the command/content actually applied always comes from the staged record, never from a fresh model call. */
  async resolvePendingAction(sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string, resume: ResumeOptions = {}): Promise<AssistantTurnResult> {
    // A staged action is removed only after it has been applied, so two overlapping approvals of
    // the same id (a double click, a retried request) would both load the record and both apply it —
    // running a command or sending an email twice. Refuse the second while the first is in flight.
    if (this.inFlightResolutions.has(pendingActionId)) {
      throw new Error(`Pending action "${pendingActionId}" is already being resolved`)
    }
    this.inFlightResolutions.add(pendingActionId)
    try {
      return await this.resolvePendingActionOnce(sessionId, transcriptKey, pendingActionId, approved, userMessage, resume)
    } finally {
      this.inFlightResolutions.delete(pendingActionId)
    }
  }

  private async resolvePendingActionOnce(sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string, resume: ResumeOptions): Promise<AssistantTurnResult> {
    // A batch-confirmation pause (see AgentLoop.runBatchToolLoop) is staged in `this.memory`, not
    // under a file/shell workspace backend — check for it first so a webTools-only assistant (no
    // fileTools/shellTools configured at all) can still resume/decline one without hitting the
    // "neither configured" guard below, which is specific to write/shell staged actions.
    const batchState = (await this.memory.get(`batch-pending:${pendingActionId}`)) as BatchPendingState | undefined
    if (batchState) {
      this.onDebugLog?.({ kind: 'approval_decision', sessionId, content: `${approved ? 'approved' : 'declined'} ${pendingActionId}` })
      return this.resolvePendingBatchConfirmation(transcriptKey, pendingActionId, approved, batchState)
    }

    const fileTools = this.fileTools
    const shellTools = this.shellTools
    const actionTools = this.actionTools
    // A pending action is staged under whichever workspace it belongs to — fileTools,
    // shellTools, and actionTools are configured independently but, in practice, share the same
    // backend/workspaceRoot pair (see PersonalAssistantOptions.shellTools's doc comment).
    const backend = fileTools?.backend ?? shellTools?.backend ?? actionTools?.backend
    const workspaceRoot = fileTools?.workspaceRoot ?? shellTools?.workspaceRoot ?? actionTools?.workspaceRoot
    if (!backend || !workspaceRoot) {
      throw new Error('turn() received pendingActionId but none of fileTools/shellTools/actionTools are configured')
    }

    this.onDebugLog?.({ kind: 'approval_decision', sessionId, content: `${approved ? 'approved' : 'declined'} ${pendingActionId}` })

    // Present only when a flat tool loop paused on this action (AgentLoop.persistPausedLoop). Taken
    // out of memory up front: it is single-use whichever way the action resolves.
    const loopState = (await this.memory.get(toolLoopPendingKey(pendingActionId))) as ToolLoopPendingState | undefined
    if (loopState) await this.memory.delete(toolLoopPendingKey(pendingActionId))

    if (!approved) {
      // write_file/run_shell_command proposals already have the user's originating request
      // logged (the tool loop's needs_approval branch appends it before ever returning here) —
      // but /undo-action <id> is staged directly by the CLI/UI, never by the model (see
      // pendingActionKind's doc comment), so there is no earlier turn where that request was
      // recorded. Without this, a declined revert would leave an orphaned "Cancelled ..."
      // assistant message in the transcript/export with no paired user turn.
      const record = await loadPendingAction(backend, workspaceRoot, pendingActionId)
      if (record?.kind === 'revert') {
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: `/undo-action ${record.revertedEntryId}` })
      }
      await discardPendingAction(backend, workspaceRoot, pendingActionId)
      this.onDebugLog?.({ kind: 'tool_call', sessionId, content: `${record?.kind ?? 'staged action'}(${pendingActionId}) → declined, nothing written or run` })
      // A chained (non-first) action from a multi-action turn may be declined after an earlier
      // action in the same chain already ran (see PendingActionRecord.chainedFrom's doc comment)
      // — claiming "nothing was written or run" in that case is simply false, so scope the claim
      // to just this action instead.
      const earlierActionRan = loopState?.messages.some((m) => m.role === 'assistant' && m.toolCalls?.some((c) => STAGED_TOOL_NAMES.has(c.name))) === true
      const reply = record?.chainedFrom || earlierActionRan ? 'Cancelled — that additional action was not run.' : 'Cancelled — nothing was written or run.'
      await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: reply, actionRecord: loopState?.actions ?? [] })
      if (record?.nextPendingActionId) {
        const chained = await this.loadChainedApproval(sessionId, backend, workspaceRoot, record.nextPendingActionId, reply)
        if (chained) return chained
      }
      return { status: 'ok', reply }
    }

    // A request that stages several actions (claude-cli: "write A, write B, tell me what you changed") ends on the last receipt, because the
    // model that staged them is gone by the time the last one is approved. The head of a chain marks where the request's actions begin.
    const stagedRecord = await loadPendingAction(backend, workspaceRoot, pendingActionId).catch(() => undefined)
    if (!stagedRecord?.chainedFrom) this.chainStartBySession.set(sessionId, this.appliedActions.length)
    let shellDurationMs: number | undefined
    let applied: Awaited<ReturnType<typeof applyPendingAction>>
    try {
      applied = await applyPendingAction(backend, workspaceRoot, pendingActionId, {
        executeShell: shellTools
          ? async (command, cwd) => {
              const startedAt = Date.now()
              try {
                return await shellTools.executeCommand(command, cwd, {
                  timeoutMs: shellTools.timeoutMs,
                  networkAllowlist: shellTools.networkAllowlist,
                })
              } finally {
                shellDurationMs = Date.now() - startedAt
              }
            }
          : undefined,
        sendEmail: actionTools?.sendEmail,
      })
    } catch (err) {
      // The staged record survives a failed apply (e.g. an email transport error) so the user can
      // approve it again — the paused tool loop it belongs to has to survive with it, or the retry
      // would run the action but could no longer continue the turn.
      if (loopState) await this.memory.set(toolLoopPendingKey(pendingActionId), loopState)
      throw err
    }

    let reply: string
    let transcriptContent: string
    // What the action itself produced, before any model call interprets it — what the debug log
    // records as the tool result and what a continuing tool loop is handed. Differs from `reply`
    // only for a shell command, whose reply may be a synthesized answer.
    let rawResult: string | undefined
    // Set by the shell branch's injection check and/or synthesis call below — absent for a
    // write confirmation or a cancelled action, same "absent when unused" convention elsewhere.
    let usage: TokenUsage | undefined
    const accumulateLocalUsage = (u: TokenUsage): void => {
      usage = {
        inputTokens: (usage?.inputTokens ?? 0) + u.inputTokens,
        outputTokens: (usage?.outputTokens ?? 0) + u.outputTokens,
        costUsd: u.costUsd !== undefined ? (usage?.costUsd ?? 0) + u.costUsd : usage?.costUsd,
      }
    }
    if (applied.kind === 'write') {
      // No diff here — it was already shown once, at the pre-approval preview (the decision
      // point that actually matters), a few lines up in the same scrollback. Repeating it here
      // duplicated content the reader had already reviewed and approved seconds earlier.
      const lineCount = applied.content === '' ? 0 : applied.content.replace(/\n$/, '').split('\n').length
      const byteCount = new TextEncoder().encode(applied.content).length
      reply = `Wrote "${applied.path}" (${lineCount} line${lineCount === 1 ? '' : 's'}, ${byteCount} byte${byteCount === 1 ? '' : 's'}).`
      transcriptContent = reply
    } else if (applied.kind === 'revert') {
      const parts: string[] = []
      if (applied.restore.length > 0) parts.push(`restored ${applied.restore.map((r) => `"${r.path}"`).join(', ')}`)
      if (applied.remove.length > 0) parts.push(`removed ${applied.remove.map((p) => `"${p}"`).join(', ')}`)
      reply = `Reverted "${applied.revertedEntryId}" — ${parts.join(' and ')}.`
      transcriptContent = reply
      // Same orphan-transcript-message fix as the decline branch above, for the approved path.
      await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: `/undo-action ${applied.revertedEntryId}` })
    } else if (applied.kind === 'email') {
      // One-shot, already delivered by applyPendingAction's injected transport — nothing to cache
      // or synthesize, just confirm what went out.
      reply = `Sent the email to ${applied.to} — subject "${applied.subject}".`
      transcriptContent = reply
    } else {
      // Command output is untrusted external content exactly the same way a fetched web
      // page is — it can carry the same injection-shaped text (e.g. a `cat`'d file or a
      // `curl`'d page) — so it gets the same detectInjectionLikelyWithLLM treatment as
      // web_search/fetch_url results. The <untrusted_external_content> boundary tags
      // themselves are a signal for a *future model call* reading this back out of the
      // transcript (see trust-tagging.ts and SYSTEM_PROMPT) — not for the human, who would
      // otherwise see literal tag markup printed into their chat bubble, indistinguishable
      // from a garbled raw page dump. So the tags go into what's saved to transcript memory,
      // not into the reply actually shown to the user.
      let rawOutput = applied.execution.output || '(no output)'
      // See commandLooksLikeNetworkRequest's doc comment: the synthesis call below never sees
      // run_shell_command's tool description, so without this note it has no way to know a
      // deny-all network allowlist turned any request in this command into a local 403 —
      // confirmed live to otherwise misattribute the block to the destination server.
      if (!shellTools?.networkAllowlist?.length && commandLooksLikeNetworkRequest(applied.command)) {
        this.networkDeniedSessions.add(sessionId)
        rawOutput +=
          '\n\n[network-containment note: outbound network access from this command is denied by default ' +
          '(no hosts on the configured allowlist) — any HTTP response code or connection failure shown above for ' +
          'an external host came from this local restriction, not from the destination itself. If the task needs live information ' +
          'from the network, tell the user you could not look it up; do not answer from memory as if it had been verified, and do not cite this command as the source of any fact. ' +
          'If the task needs something downloaded or installed, tell the user it could not be fetched; do not look for a copy elsewhere on this machine ' +
          '(other projects, result or build folders, system directories) and do not install anything system-wide (sudo, --break-system-packages) to get around the restriction.]'
      }
      const injection = await detectInjectionLikelyWithLLM(rawOutput, this.llmClient, this.model(), accumulateLocalUsage)
      const body = withInjectionWarning(rawOutput, injection)
      const statusLine = `Ran \`${applied.command}\` (exit code ${applied.execution.exitCode ?? 'n/a'}${applied.execution.timedOut ? ', timed out' : ''}${shellDurationMs !== undefined ? `, ${formatDuration(shellDurationMs)}` : ''}):`

      // Fallback shape if synthesis below fails or returns nothing — same clean-reply/
      // tagged-transcript split as a write confirmation would otherwise skip needing.
      reply = `${statusLine}\n${body}`
      transcriptContent = `${statusLine}\n${wrapUntrusted(body)}`
      rawResult = reply

      // Synthesize an actual answer from the real output instead of just handing back the
      // raw dump — a bare command's stdout often can't answer what was actually asked (e.g.
      // "tell me if these are wired reasonably" from a `grep -rl` file listing). This is the
      // one real LLM call T4's "no second call" reasoning was about avoiding for *re-deriving
      // the staged action* — that reasoning doesn't apply here, since the command/content
      // itself is never re-derived, only interpreted after the fact.
      //
      // Skipped when the originating tool loop is going to continue (loopState, below): the model
      // reads the result as its own tool result there and decides what to do next.
      if (!loopState) {
        try {
          // Earlier turns come first, so a follow-up question's answer is grounded in the same
          // conversation the user is having (without them this call saw only the current message —
          // "there are no earlier findings"). The command output is framed as what it is: the
          // assistant's own tool output, not something the user attached.
          const history = await this.recentHistory(transcriptKey, userMessage)
          const synthesized = await this.llmClient.callChatSync(
            [
              { role: 'system', content: SYNTHESIS_SYSTEM_PROMPT },
              ...history,
              { role: 'user', content: `My request: "${userMessage}"\n\n[Output of the command you ran on my behalf just now — tool output, not something I sent you:]\n${statusLine}\n${wrapUntrusted(body)}` },
            ],
            { model: this.model(), onUsage: accumulateLocalUsage },
          )
          // callChatSync has none of callChatStructured's leaked-tool-call recovery/retry
          // machinery (openai-compatible-client.ts's parseLeakedToolCallSyntax, agent-loop.ts's
          // own retry guard) — a model that leaks its native tool-call syntax as plain text here
          // (observed live: deepseek/deepseek-v4-flash-0731, wanting to call a tool that doesn't
          // exist in this no-tools synthesis call at all) would otherwise be trusted verbatim as
          // the user-facing reply. Falls back to the raw dump already assigned above, exactly like
          // an empty/failed synthesis already does.
          if (synthesized.trim() && !looksLikeUnparsedToolCall(synthesized)) {
            reply = synthesized
            transcriptContent = synthesized
          }
        } catch {
          // Falls back to the raw dump already assigned above — a broken synthesis call must
          // never mean no reply at all.
        }
      }
    }

    // Unlike a live tool-loop call (agent-loop.ts's own onDebugLog next to executeToolCall), a
    // staged write_file/run_shell_command/email/revert is the highest-consequence action category
    // — always-staged specifically because it's consequential (see tool-policy.ts's
    // ALWAYS_REQUIRE_APPROVAL_TOOLS) — yet this whole apply path previously had no debug-log call
    // at all, so it never showed up in the same live log stream as every read-only tool call.
    // Confirmed live: under dangerouslySkipPermissions, a real `git add`/commit genuinely ran here
    // with zero trace in the log a human was watching to monitor for issues.
    const toolCallDescription =
      applied.kind === 'write' ? `write_file({"path":"${applied.path}"})`
      : applied.kind === 'revert' ? `undo_action({"id":"${applied.revertedEntryId}"})`
      : applied.kind === 'email' ? `send_email({"to":"${applied.to}","subject":"${applied.subject}"})`
      : `run_shell_command({"command":"${applied.command}","cwd":"${applied.cwd}"})`
    const loggedResult = rawResult ?? reply
    this.onDebugLog?.({ kind: 'tool_call', sessionId, content: `${toolCallDescription} →\n${loggedResult.slice(0, 4000)}${loggedResult.length > 4000 ? `\n… (truncated, ${loggedResult.length} chars total)` : ''}` })

    // Hand the result back to the model inside the loop that asked for it, so the turn carries on
    // (more reads, further approvals, a real final answer) instead of ending on one command.
    const thisAction = describeAppliedAction(applied)
    if (thisAction) {
      this.appliedActions.push(thisAction)
      this.appliedActionDetails.push(applied.kind === 'write' ? `${thisAction}:\n${formatWriteDiff((applied as { previousContent?: string }).previousContent, (applied as { content: string }).content, AUDIT_DIFF_MAX_LINES)}` : thisAction)
    }
    if (applied.kind === 'shell' && applied.execution) {
      const out = applied.execution.output ?? ''
      this.recentCommandOutputs.push({ command: applied.command, output: out.length > 8000 ? `${out.slice(0, 4000)}\n[… middle of the output not shown …]\n${out.slice(-4000)}` : out })
      if (this.recentCommandOutputs.length > 6) this.recentCommandOutputs.shift()
    }
    const actionsSoFar = [...(loopState?.actions ?? []), ...(thisAction ? [thisAction] : [])]
    if (loopState && applied.kind !== 'revert') {
      let loopResult: ToolLoopResult | undefined
      try {
        const toolResult = applied.kind === 'shell' ? transcriptContent : reply
        loopResult = await this.agentLoop.resumeToolLoop(loopState, toolResult, resume.onToken, resume.onToolStep, accumulateLocalUsage, actionsSoFar)
      } catch (err) {
        // The action already ran: never lose its outcome to a failed model call. Falls back to the
        // raw result already assigned above, like a failed synthesis does.
        console.error('[resume tool loop failed]', err)
      }
      if (loopResult?.kind === 'final') {
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: loopResult.content, actionRecord: actionsSoFar })
        return { status: 'ok', reply: loopResult.content, usage, sources: loopResult.sources.length > 0 ? loopResult.sources : undefined }
      }
      if (loopResult) {
        if (resume.handleLoopPause) return resume.handleLoopPause(loopResult)
        return loopResult.kind === 'needs_approval'
          ? { status: 'needs_approval', reply: null, reason: loopResult.reason, riskLevel: 'HIGH', pendingActionId: loopResult.pendingActionId, pendingActionKind: loopResult.pendingActionKind }
          : { status: 'escalated', reply: null, reason: loopResult.reason, riskLevel: 'HIGH' }
      }
    }

    // The last approved action of a chain: say what the whole request changed, from the system's own record of what was applied (never the
    // model's account), so the person gets the report they asked for instead of only the final receipt.
    if (stagedRecord?.chainedFrom && !applied.nextPendingActionId && !loopState && (applied.kind === 'write' || applied.kind === 'email')) {
      const chain = this.appliedActions.slice(this.chainStartBySession.get(sessionId) ?? this.appliedActions.length - 1)
      if (chain.length > 1) {
        reply = `${reply}\n\nEverything you approved for this request is done. What changed:\n${chain.map((a) => `- ${a}`).join('\n')}`
        transcriptContent = reply
      }
    }
    await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: transcriptContent, actionRecord: applied.kind === 'shell' || loopState ? actionsSoFar : [] })
    if (applied.nextPendingActionId) {
      const chained = await this.loadChainedApproval(sessionId, backend, workspaceRoot, applied.nextPendingActionId, reply)
      if (chained) return chained
    }
    return { status: 'ok', reply, usage }
  }

  /** The conversation before the current user message, for the no-tools synthesis call. The current message was already appended to the transcript when the turn paused, so it is dropped here. */
  private async recentHistory(transcriptKey: string, userMessage: string): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
    const transcript = ((await this.memory.get(transcriptKey)) as { role: string; content: string }[] | undefined) ?? []
    const prior = [...transcript]
    const last = prior[prior.length - 1]
    if (last?.role === 'user' && last.content === userMessage) prior.pop()
    return prior
      .filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant')
      .slice(-SYNTHESIS_HISTORY_MESSAGES)
  }

  /**
   * After resolvePendingAction resolves one staged action (approved or declined), checks whether
   * it was chained to a second approval-gated action staged from the same originating turn (see
   * file-tools-mcp-server.mjs's stagePendingAction doc comment — e.g. a single "run X AND write
   * Y" request). Without this, the second action sat in `.pending-actions/` forever: never
   * surfaced for approval, never executed, never even mentioned as still pending.
   * `previousOutcome` (the reply text already computed for the just-resolved action) is folded
   * into the next prompt's `reason` so cli.ts's recursive needs_approval → handleTurn flow reads
   * as one continuous exchange rather than jumping straight to an unexplained second question.
   * Returns undefined if the linked record is missing or of a kind that's never legitimately
   * chained ('revert', staged only by /undo-action, alone) — a broken link must never crash the
   * turn, just stop chaining and fall back to the caller's own `status: 'ok'`.
   */
  private async loadChainedApproval(
    sessionId: string,
    backend: FsBackend,
    workspaceRoot: string,
    nextPendingActionId: string,
    previousOutcome: string,
  ): Promise<AssistantTurnResult | undefined> {
    let next: Awaited<ReturnType<typeof loadPendingAction>>
    let writePreviousContent: string | undefined
    try {
      next = await loadPendingAction(backend, workspaceRoot, nextPendingActionId)
      if (next?.kind === 'write') writePreviousContent = await readCurrentFileContent(backend, workspaceRoot, next.path)
    } catch (err) {
      // The previous action has already been resolved: a corrupt or out-of-workspace chained record must
      // not turn that into an error and hide its outcome.
      console.error(`[approval] could not load the chained pending action "${nextPendingActionId}":`, err)
      return undefined
    }
    if (!next) return undefined
    let reason: string | undefined
    if (next.kind === 'write') {
      reason = `${previousOutcome}\n\nNext, it also proposes writing to "${next.path}":\n${formatWriteDiff(writePreviousContent, next.content)}`
    } else if (next.kind === 'shell') {
      reason = `${previousOutcome}\n\nNext, it also proposes running: ${next.command}\n  (cwd: ${next.cwd})`
    } else if (next.kind === 'email') {
      reason = `${previousOutcome}\n\nNext, it also proposes sending an email:\n  To: ${next.to}\n  Subject: ${next.subject}\n\n${previewContent(next.body)}`
    }
    if (!reason) return undefined
    this.onDebugLog?.({ kind: 'approval_request', sessionId, content: `${next.kind} ${next.id}: ${reason}` })
    return {
      status: 'needs_approval',
      reply: null,
      reason,
      riskLevel: 'HIGH',
      pendingActionId: next.id,
      pendingActionKind: next.kind,
    }
  }

  /**
   * Resolves a batch confirmation pause (see AgentLoop.runBatchToolLoop's confirmation gate)
   * once the caller resumes via `turn(message, { approved, pendingActionId })`. Declining
   * resolves the turn immediately with only the probed items' real results, explicitly listing
   * every unprobed item as not attempted. Approving continues resolving the remaining items with
   * zero re-probing — the probe results loaded from `batchState` are reused as-is.
   */
  private async resolvePendingBatchConfirmation(
    transcriptKey: string,
    pendingActionId: string,
    approved: boolean,
    batchState: BatchPendingState,
  ): Promise<AssistantTurnResult> {
    await this.memory.delete(`batch-pending:${pendingActionId}`)
    classifyAndTraceExecutionMode(this.onTrace, { isPlanCancelBypass: false, isBatchResearch: true, isTrivial: false, requiresApproval: false })

    // Both outcomes below skip the per-turn HarnessRuntime run entirely (same as the triviality
    // fast path) — an empty nodeExecutionOrder/verificationHealth/layerActivity plus a populated
    // batchBudget, rather than an absent trace, so a "Why?"/run-detail panel still has something
    // to render.
    if (!approved) {
      const findingsBlock = batchState.probedResults.map((r) => `### ${r.item}\n${r.content}`).join('\n\n')
      const notAttemptedBlock = batchState.remainingItems.map((i) => `- ${i}`).join('\n')
      const reply = `Here's what I found before stopping, as requested:\n\n${findingsBlock}\n\nNot attempted:\n${notAttemptedBlock}`
      await this.session.appendTranscriptMessage(batchState.sessionId, transcriptKey, { role: 'assistant', content: reply })
      const trace: AssistantTrace = {
        nodeExecutionOrder: [],
        verificationHealth: { strength: 0, feasibility: 0 },
        layerActivity: [],
        batchBudget: buildBatchBudgetTrace(
          batchState.probedResults.length + batchState.remainingItems.length,
          batchState.projectedTotal,
          batchState.probedResults,
        ),
      }
      return { status: 'ok', reply, harnessSkipped: true, trace }
    }

    // Absent (stays undefined) if none of the resumed calls report usage — same "absent when
    // unused" convention as runTurn's own accumulateUsage/usageTotal.
    let usage: TokenUsage | undefined
    const accumulateLocalUsage = (u: TokenUsage): void => {
      usage = {
        inputTokens: (usage?.inputTokens ?? 0) + u.inputTokens,
        outputTokens: (usage?.outputTokens ?? 0) + u.outputTokens,
        costUsd: u.costUsd !== undefined ? (usage?.costUsd ?? 0) + u.costUsd : usage?.costUsd,
      }
    }

    const { resolutions, notAttempted } = await this.agentLoop.resolveRemainingBatchItems(
      batchState.probedResults,
      batchState.remainingItems,
      batchState.systemPrompt,
      batchState.sessionId,
      undefined,
      accumulateLocalUsage,
    )
    const reply = await this.agentLoop.synthesizeBatchReply(
      batchState.userMessage,
      batchState.systemPrompt,
      resolutions,
      notAttempted,
      undefined,
      accumulateLocalUsage,
    )
    await this.session.appendTranscriptMessage(batchState.sessionId, transcriptKey, { role: 'assistant', content: reply })
    const trace: AssistantTrace = {
      nodeExecutionOrder: [],
      verificationHealth: { strength: 0, feasibility: 0 },
      layerActivity: [],
      batchBudget: buildBatchBudgetTrace(
        batchState.probedResults.length + batchState.remainingItems.length,
        batchState.projectedTotal,
        resolutions,
      ),
    }
    return { status: 'ok', reply, usage, harnessSkipped: true, trace }
  }
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}
