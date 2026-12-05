import { resolvePendingActionOnce, resolveBatchConfirmation, loadChainedApproval as loadChainedApprovalOf, type PendingResolutionPorts, appliedActionReply, appliedToolCallLabel, proposedAnyOf, shellStatusLine, batchDeclineReply, createApprovalLedger, declineReply, describeAppliedAction, loggedToolResult, networkContainmentNote, type ILLMClient, type MemoryAdapter, type TokenUsage, type FsBackend } from '@buildaharness/runtime'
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

  /** What was carried out through approvals, the recent command outputs, the network-containment sessions and the overlapping-approval guard (shared `approval_resolution` part). */
  private readonly ledger = createApprovalLedger()
  /** Every write, command and email carried out through an approval, in order (a turn's slice is what the system recorded for it). */
  readonly appliedActions: string[] = this.ledger.appliedActions
  /** Parallel to appliedActions (same indices): for a write, the lines it changed as a short diff, so the reply audit can tell whether a reply's account of the file is true (W1); the same clause as appliedActions for every other kind. */
  readonly appliedActionDetails: string[] = this.ledger.appliedActionDetails
  /** The command and the start/end of the output of each shell command run through an approval (for the reply audit). */
  readonly recentCommandOutputs: { command: string; output: string }[] = this.ledger.recentCommandOutputs
  networkDenied(sessionId: string): boolean {
    return this.ledger.networkDenied(sessionId)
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
    // Two overlapping approvals of one id would both apply it; the ledger refuses the second while the first is in flight.
    return this.ledger.exclusive(pendingActionId, () => this.resolvePendingActionOnce(sessionId, transcriptKey, pendingActionId, approved, userMessage, resume))
  }

  private resolvePendingActionOnce(sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string, resume: ResumeOptions): Promise<AssistantTurnResult> {
    return resolvePendingActionOnce(this.resolutionPorts(resume, transcriptKey), { sessionId, transcriptKey, pendingActionId, approved, userMessage })
  }

  /** The ports of the shared resolution sequencer (parts.pending_resolution): where staged records live, how they are applied and worded, and the shapes of the results. */
  private resolutionPorts(resume: ResumeOptions, transcriptKey: string): PendingResolutionPorts<{ backend: FsBackend; root: string }, NonNullable<Awaited<ReturnType<typeof loadPendingAction>>>, Awaited<ReturnType<typeof applyPendingAction>>, ToolLoopPendingState, BatchPendingState, AssistantTurnResult> {
    type Applied = Awaited<ReturnType<typeof applyPendingAction>>
    return {
      batchState: async (id) => (await this.memory.get(`batch-pending:${id}`)) as BatchPendingState | undefined,
      resolveBatch: (id, approved, state) => this.resolvePendingBatchConfirmation(transcriptKey, id, approved, state),
      workspace: () => {
        // A pending action is staged under whichever workspace it belongs to; fileTools, shellTools and actionTools are configured independently but in practice share one backend/workspaceRoot pair.
        const backend = this.fileTools?.backend ?? this.shellTools?.backend ?? this.actionTools?.backend
        const root = this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot
        return backend && root ? { backend, root } : undefined
      },
      log: (kind, sessionId, content) => this.onDebugLog?.({ kind, sessionId, content }),
      takeLoop: async (id) => {
        const state = (await this.memory.get(toolLoopPendingKey(id))) as ToolLoopPendingState | undefined
        if (state) await this.memory.delete(toolLoopPendingKey(id))
        return state
      },
      restoreLoop: (id, state) => this.memory.set(toolLoopPendingKey(id), state),
      loadRecord: (w, id) => loadPendingAction(w.backend, w.root, id),
      discard: (w, id) => discardPendingAction(w.backend, w.root, id),
      appendTranscript: (sessionId, key, message) => this.session.appendTranscriptMessage(sessionId, key, message),
      earlierActionRan: (loop) => proposedAnyOf(loop?.messages, STAGED_TOOL_NAMES),
      declineReply,
      chained: (sessionId, w, nextId, previous) => this.loadChainedApproval(sessionId, w.backend, w.root, nextId, previous),
      beginRequest: (sessionId, chained) => this.ledger.beginRequest(sessionId, chained),
      apply: async (w, id) => {
        const shellTools = this.shellTools
        let durationMs: number | undefined
        const applied = await applyPendingAction(w.backend, w.root, id, {
          executeShell: shellTools
            ? async (command, cwd) => {
                const startedAt = Date.now()
                try {
                  return await shellTools.executeCommand(command, cwd, { timeoutMs: shellTools.timeoutMs, networkAllowlist: shellTools.networkAllowlist })
                } finally {
                  durationMs = Date.now() - startedAt
                }
              }
            : undefined,
          sendEmail: this.actionTools?.sendEmail,
        })
        return { applied, durationMs }
      },
      receipt: (applied) => appliedActionReply(applied as Parameters<typeof appliedActionReply>[0]),
      explainShell: (applied, ctx) => this.explainShellOutput(applied as Extract<Applied, { kind: 'shell' }>, ctx),
      describe: (applied) => appliedToolCallLabel(applied),
      record: (applied) => {
        const thisAction = describeAppliedAction(applied)
        if (thisAction) this.ledger.record(thisAction, applied.kind === 'write' ? `${thisAction}:\n${formatWriteDiff((applied as { previousContent?: string }).previousContent, (applied as { content: string }).content, AUDIT_DIFF_MAX_LINES)}` : thisAction)
        if (applied.kind === 'shell' && applied.execution) this.ledger.recordCommandOutput(applied.command, applied.execution.output ?? '')
        return thisAction
      },
      continueLoop: async (loop, toolResult, actionsSoFar, usage) => {
        const loopResult = await this.agentLoop.resumeToolLoop(loop, toolResult, resume.onToken, resume.onToolStep, usage, actionsSoFar)
        if (loopResult.kind === 'final') return { kind: 'final', content: loopResult.content, build: (u) => ({ status: 'ok', reply: loopResult.content, usage: u, sources: loopResult.sources.length > 0 ? loopResult.sources : undefined }) }
        return {
          kind: 'pause',
          build: () => {
            if (resume.handleLoopPause) return resume.handleLoopPause(loopResult)
            return loopResult.kind === 'needs_approval'
              ? { status: 'needs_approval', reply: null, reason: loopResult.reason, riskLevel: 'HIGH', pendingActionId: loopResult.pendingActionId, pendingActionKind: loopResult.pendingActionKind }
              : { status: 'escalated', reply: null, reason: loopResult.reason, riskLevel: 'HIGH' }
          },
        }
      },
      chain: (sessionId) => this.ledger.chain(sessionId),
      done: (reply, usage) => ({ status: 'ok', reply, usage }),
      declinedDone: (reply) => ({ status: 'ok', reply }),
      reportError: (message, err) => console.error(message, err),
      logged: loggedToolResult,
    }
  }

  /** A command's output as the reply and the transcript carry it: injection-checked, tagged for a later model call, and (unless a paused loop continues) turned into an answer by one synthesis call that falls back to the raw output. */
  private async explainShellOutput(
    applied: { command: string; execution: { output?: string } },
    ctx: { sessionId: string; transcriptKey: string; userMessage: string; durationMs: number | undefined; continuing: boolean; usage: (u: TokenUsage) => void },
  ): Promise<{ reply: string; transcriptContent: string; rawResult: string }> {
    const shellTools = this.shellTools
    // Command output is untrusted external content like a fetched page: the injection check is the same. The boundary tags are a signal for a future model call reading the transcript, not for the human, so they go into the saved transcript, not the shown reply.
    let rawOutput = applied.execution.output || '(no output)'
    // The synthesis call never sees run_shell_command's tool description, so without this note it cannot know a deny-all network allowlist turned a request into a local 403.
    if (!shellTools?.networkAllowlist?.length && commandLooksLikeNetworkRequest(applied.command)) {
      this.ledger.markNetworkDenied(ctx.sessionId)
      rawOutput += networkContainmentNote()
    }
    const injection = await detectInjectionLikelyWithLLM(rawOutput, this.llmClient, this.model(), ctx.usage)
    const body = withInjectionWarning(rawOutput, injection)
    const statusLine = shellStatusLine(applied as Parameters<typeof shellStatusLine>[0], ctx.durationMs)
    let reply = `${statusLine}\n${body}`
    let transcriptContent = `${statusLine}\n${wrapUntrusted(body)}`
    const rawResult = reply
    // Skipped when the originating tool loop continues: the model reads the result as its own tool result there.
    if (!ctx.continuing) {
      try {
        const history = await this.recentHistory(ctx.transcriptKey, ctx.userMessage)
        const synthesized = await this.llmClient.callChatSync(
          [
            { role: 'system', content: SYNTHESIS_SYSTEM_PROMPT },
            ...history,
            { role: 'user', content: `My request: "${ctx.userMessage}"\n\n[Output of the command you ran on my behalf just now — tool output, not something I sent you:]\n${statusLine}\n${wrapUntrusted(body)}` },
          ],
          { model: this.model(), onUsage: ctx.usage },
        )
        // callChatSync has none of the leaked-tool-call recovery: a model that leaks its tool-call syntax as text must not be trusted as the reply.
        if (synthesized.trim() && !looksLikeUnparsedToolCall(synthesized)) {
          reply = synthesized
          transcriptContent = synthesized
        }
      } catch {
        // Falls back to the raw dump: a broken synthesis call must never mean no reply at all.
      }
    }
    return { reply, transcriptContent, rawResult }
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

  /** The prompt for the action chained to a resolved one (see parts.pending_resolution's loadChainedApproval; a staged action is chained from the same originating turn, see file-tools-mcp-server.mjs's stagePendingAction). */
  private loadChainedApproval(sessionId: string, backend: FsBackend, workspaceRoot: string, nextPendingActionId: string, previousOutcome: string): Promise<AssistantTurnResult | undefined> {
    type Next = NonNullable<Awaited<ReturnType<typeof loadPendingAction>>>
    return loadChainedApprovalOf<Next, AssistantTurnResult>(
      {
        load: async (id) => {
          const next = await loadPendingAction(backend, workspaceRoot, id)
          return { next, writePreviousContent: next?.kind === 'write' ? await readCurrentFileContent(backend, workspaceRoot, next.path) : undefined }
        },
        show: { writeDiff: (next, previous) => formatWriteDiff(previous, (next as { content: string }).content), emailBody: previewContent },
        log: (sid, content) => this.onDebugLog?.({ kind: 'approval_request', sessionId: sid, content }),
        reportError: (message, err) => console.error(message, err),
        needsApproval: (next, reason) => ({ status: 'needs_approval', reply: null, reason, riskLevel: 'HIGH', pendingActionId: next.id, pendingActionKind: next.kind }),
      },
      sessionId,
      nextPendingActionId,
      previousOutcome,
    )
  }

  /**
   * Resolves a batch confirmation pause (see AgentLoop.runBatchToolLoop's confirmation gate)
   * once the caller resumes via `turn(message, { approved, pendingActionId })`. Declining
   * resolves the turn immediately with only the probed items' real results, explicitly listing
   * every unprobed item as not attempted. Approving continues resolving the remaining items with
   * zero re-probing — the probe results loaded from `batchState` are reused as-is.
   */
  private resolvePendingBatchConfirmation(
    transcriptKey: string,
    pendingActionId: string,
    approved: boolean,
    batchState: BatchPendingState,
  ): Promise<AssistantTurnResult> {
    // Both outcomes skip the per-turn HarnessRuntime run (an empty nodeExecutionOrder/verificationHealth/layerActivity plus a populated batchBudget, so a "Why?" panel still has something to render).
    const trace = (state: BatchPendingState, resolutions: typeof state.probedResults | undefined): AssistantTrace => ({
      nodeExecutionOrder: [],
      verificationHealth: { strength: 0, feasibility: 0 },
      layerActivity: [],
      batchBudget: buildBatchBudgetTrace(state.probedResults.length + state.remainingItems.length, state.projectedTotal, resolutions ?? state.probedResults),
    })
    return resolveBatchConfirmation<BatchPendingState, BatchPendingState['probedResults'][number], AssistantTrace, AssistantTurnResult>(
      {
        discard: () => this.memory.delete(`batch-pending:${pendingActionId}`),
        traceMode: () => classifyAndTraceExecutionMode(this.onTrace, { isPlanCancelBypass: false, isBatchResearch: true, isTrivial: false, requiresApproval: false }),
        declineReply: (state) => batchDeclineReply(state.probedResults, state.remainingItems),
        appendTranscript: (sessionId, content) => this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content }),
        trace,
        resolveRemaining: (state, usage) => this.agentLoop.resolveRemainingBatchItems(state.probedResults, state.remainingItems, state.systemPrompt, state.sessionId, undefined, usage),
        synthesize: (state, resolutions, notAttempted, usage) => this.agentLoop.synthesizeBatchReply(state.userMessage, state.systemPrompt, resolutions, notAttempted, undefined, usage),
        declined: (reply, t) => ({ status: 'ok', reply, harnessSkipped: true, trace: t }),
        approved: (reply, usage, t) => ({ status: 'ok', reply, usage, harnessSkipped: true, trace: t }),
      },
      batchState,
      approved,
    )
  }
}
