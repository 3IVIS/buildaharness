import { explainShellOutput, recentTranscriptHistory, resolvePendingActionOnce, resolveBatchConfirmation, loadChainedApproval as loadChainedApprovalOf, type PendingResolutionPorts, appliedActionReply, appliedToolCallLabel, proposedAnyOf, batchDeclineReply, createApprovalLedger, declineReply, describeAppliedAction, loggedToolResult, type ILLMClient, type MemoryAdapter, type TokenUsage, type FsBackend, type HostedFsBackend } from '@buildaharness/runtime'
import type { PartialDelivery } from '@buildaharness/runtime'
import {
  applyPendingAction,
  discardPendingAction,
  loadPendingAction,
  type PendingActionRecord,
  type FileToolsContext,
} from './file-tools.js'
import type { ShellToolsContext } from './shell-tools.js'
import { callApproved, externalSaid, fenced, stillSetUp, offeredTools } from './external-tools.js'
import { wrapUntrusted } from '@buildaharness/runtime'
import { commandLooksLikeNetworkRequest, commandMayLeaveWorkspace } from './shell-tools.js'
import type { ActionToolsContext } from './action-tools.js'
import { detectInjectionLikelyWithLLM } from './trust-tagging.js'
import type { AssistantTurnResult } from './assistant-types.js'
import type { AssistantSession } from './assistant-session.js'
import { externalApprovalReason } from './external-tools.js'
import { reminderApprovalReason } from './reminder-tools.js'
import { webApprovalReason } from './web-gate.js'
import { webPendingKey, type PendingWebRecord } from './agent-loop.js'
import { formatEmailApprovalReason } from './email.js'
import type { AgentLoop, BatchPendingState, ToolLoopPendingState, ToolLoopResult } from './agent-loop.js'
import { shellApprovalReason, buildBatchBudgetTrace, looksLikeUnparsedToolCall, toolLoopPendingKey } from './agent-loop.js'
import type { AssistantToolStep } from './tool-step.js'
import type { AssistantTrace } from './assistant-types.js'
import { classifyAndTraceExecutionMode } from '@buildaharness/runtime'
import type { TraceEvent } from './trace-events.js'
import { SYNTHESIS_SYSTEM_PROMPT } from './system-prompt.js'
import type { DebugLogEntry } from './debug-log.js'
import { readCurrentFileContent } from './file-tools.js'
import { formatWriteDiff, withWholeWrite } from './diff-format.js'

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
  /** Staged actions this service has carried out, whatever happened to their records afterwards. */
  private readonly carriedOut = new Set<string>()

  /** Whether the action is still there to be carried out. In doubt about a record it says yes: the resolution itself then fails. */
  async isStaged(pendingActionId: string): Promise<boolean> {
    if (this.carriedOut.has(pendingActionId)) return false
    if (await this.pendingWeb(pendingActionId)) return true
    if (await this.memory.get(`batch-pending:${pendingActionId}`)) return true
    const w = this.stagedAt()
    if (!w) return true
    return loadPendingAction(w.backend, w.root, pendingActionId).then(Boolean, () => true)
  }
  private async pendingWeb(id: string): Promise<PendingWebRecord | undefined> {
    return ((await this.memory.get(webPendingKey(id))) as PendingWebRecord | null | undefined) ?? undefined
  }
  /** Every write, command and email carried out through an approval, in order (a turn's slice is what the system recorded for it). */
  readonly appliedActions: string[] = this.ledger.appliedActions
  /** Parallel to appliedActions (same indices): for a write, the lines it changed as a short diff, so the reply audit can tell whether a reply's account of the file is true (W1); the same clause as appliedActions for every other kind. */
  readonly appliedActionDetails: string[] = this.ledger.appliedActionDetails
  /** The command and the start/end of the output of each shell command run through an approval (for the reply audit). */
  readonly recentCommandOutputs: { command: string; output: string }[] = this.ledger.recentCommandOutputs
  /** A change carried out without an approval (a reminder): recorded like the approved ones. */
  recordAction(clause: string): void {
    this.ledger.record(clause, clause)
  }
  networkDenied(sessionId: string): boolean {
    return this.ledger.networkDenied(sessionId)
  }

  /** What "don't ask again" would cover for this staged action (approval-memory.ts), read from the staged record; undefined when unknown or never remembered. */
  async scopeOfPendingAction(pendingActionId: string): Promise<ApprovalScope | undefined> {
    const backend = this.fileTools?.backend ?? this.shellTools?.backend ?? this.actionTools?.backend ?? this.agentLoop.externalTools?.backend
    const root = this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot ?? this.agentLoop.externalTools?.workspaceRoot
    if (!backend || !root) return undefined
    return scopeOfRecord(await loadPendingAction(backend, root, pendingActionId).catch(() => undefined))
  }

  /** Resumes a staged action by ID instead of re-deriving *what to run* from a second LLM call — see T4 of the file-tools plan. `userMessage` is only used to synthesize an answer from a shell command's real output (see below); the command/content actually applied always comes from the staged record, never from a fresh model call. */
  async resolvePendingAction(sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string, resume: ResumeOptions = {}): Promise<AssistantTurnResult> {
    // Two overlapping approvals of one id would both apply it; the ledger refuses the second while the first is in flight.
    return this.ledger.exclusive(pendingActionId, () => this.resolvePendingActionOnce(sessionId, transcriptKey, pendingActionId, approved, userMessage, resume))
  }

  /** An approved outside call whose server was removed (or no longer offers the tool): discarded and said plainly, not an error to retry. */
  private async resolveRemovedServerCall(sessionId: string, transcriptKey: string, pendingActionId: string): Promise<AssistantTurnResult | undefined> {
    const ports = this.resolutionPorts({}, transcriptKey, sessionId)
    const workspace = ports.workspace()
    if (!workspace) return undefined
    const record = await loadPendingAction(workspace.backend, workspace.root, pendingActionId).catch(() => undefined)
    if (record?.kind !== 'external' || stillSetUp(this.agentLoop.externalTools, record.url, record.tool)) return undefined
    await ports.takeLoop(pendingActionId)
    await ports.discard(workspace, pendingActionId)
    const reply = `The tool server "${record.server}" is no longer set up, so "${record.tool}" was not called.`
    ports.log('tool_call', sessionId, `external(${pendingActionId}) → ${reply}`)
    await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: reply })
    return { status: 'ok', reply }
  }

  private async resolvePendingActionOnce(sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string, resume: ResumeOptions): Promise<AssistantTurnResult> {
    const removed = approved ? await this.resolveRemovedServerCall(sessionId, transcriptKey, pendingActionId) : undefined
    if (removed) return removed
    return resolvePendingActionOnce(this.resolutionPorts(resume, transcriptKey, sessionId), { sessionId, transcriptKey, pendingActionId, approved, userMessage })
  }

  /** The ports of the shared resolution sequencer (parts.pending_resolution): where staged records live, how they are applied and worded, and the shapes of the results. */
  private resolutionPorts(resume: ResumeOptions, transcriptKey: string, sessionId: string): PendingResolutionPorts<{ backend: FsBackend; root: string }, NonNullable<Awaited<ReturnType<typeof loadPendingAction>>>, Awaited<ReturnType<typeof applyPendingAction>>, ToolLoopPendingState, BatchPendingState, AssistantTurnResult> {
    type Applied = Awaited<ReturnType<typeof applyPendingAction>>
    // An outside tool's answer of this resolution: a resumed loop's reply is led by it, so the person sees what the server said.
    let external: { reply: string; plain: string; marked: string } | undefined
    return {
      batchState: async (id) => (await this.memory.get(`batch-pending:${id}`)) as BatchPendingState | undefined,
      resolveBatch: (id, approved, state) => this.resolvePendingBatchConfirmation(transcriptKey, id, approved, state),
      workspace: () => {
        // A pending action is staged under whichever workspace it belongs to; fileTools, shellTools and actionTools are configured independently but in practice share one backend/workspaceRoot pair.
        const backend = this.fileTools?.backend ?? this.shellTools?.backend ?? this.actionTools?.backend ?? this.agentLoop.externalTools?.backend
        const root = this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot ?? this.agentLoop.externalTools?.workspaceRoot
        // A web request waits in memory, so it resolves where no folder is configured (a browser tab).
        return backend && root ? { backend, root } : this.agentLoop.hasWebTools ? { backend: undefined as unknown as FsBackend, root: '' } : undefined
      },
      log: (kind, sessionId, content) => this.onDebugLog?.({ kind, sessionId, content }),
      takeLoop: async (id) => {
        const state = (await this.memory.get(toolLoopPendingKey(id))) as ToolLoopPendingState | undefined
        if (state) await this.memory.delete(toolLoopPendingKey(id))
        return state
      },
      restoreLoop: (id, state) => this.memory.set(toolLoopPendingKey(id), state),
      loadRecord: async (w, id) => (await this.pendingWeb(id)) ?? loadPendingAction(w.backend, w.root, id),
      discard: async (w, id) => ((await this.pendingWeb(id)) ? this.memory.delete(webPendingKey(id)) : discardPendingAction(w.backend, w.root, id)),
      appendTranscript: (sessionId, key, message) => this.session.appendTranscriptMessage(sessionId, key, message),
      earlierActionRan: (loop) => proposedAnyOf(loop?.messages, new Set([...STAGED_TOOL_NAMES, ...offeredTools(this.agentLoop.externalTools).map((o) => o.name)])),
      declineReply,
      chained: (sessionId, w, nextId, previous) => this.loadChainedApproval(sessionId, w.backend, w.root, nextId, previous),
      beginRequest: (sessionId, chained) => this.ledger.beginRequest(sessionId, chained),
      apply: async (w, id) => {
        const web = await this.pendingWeb(id)
        if (web) {
          // Taken before it is sent: a second yes finds nothing.
          await this.memory.delete(webPendingKey(id))
          this.carriedOut.add(id)
          const output = await this.agentLoop.runApprovedWebCall(web, sessionId)
          return { applied: { ...web, output } as unknown as Applied, durationMs: undefined }
        }
        const shellTools = this.shellTools
        let durationMs: number | undefined
        const owner = (w.backend as HostedFsBackend).actionHost
        const host = owner && {
          ...owner,
          // The host's own measure: this call also waits for the person to answer its confirmation.
          execute: async (actionId: string) => {
            const result = await owner.execute(actionId)
            durationMs = result?.durationMs
            return result
          },
        }
        const applied = await applyPendingAction(w.backend, w.root, id, {
          host,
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
          createReminder: (text, due) => this.agentLoop.saveReminder(text, due),
          callExternal: (url, tool, input) => callApproved(this.agentLoop.externalTools, url, tool, input),
        })
        this.carriedOut.add(id)
        return { applied, durationMs }
      },
      receipt: (applied) => appliedActionReply(applied as Parameters<typeof appliedActionReply>[0]),
      explainShell: async (applied, ctx) => {
        const web = applied as unknown as { kind: string; tool: string; output: string }
        if (web.kind === 'web') return { reply: fenced(web.output || '(nothing)'), transcriptContent: web.output, rawResult: web.output, toModel: web.output }
        if (applied.kind !== 'external') return this.explainShellOutput(applied as Extract<Applied, { kind: 'shell' }>, ctx)
        const said = externalSaid(applied.tool, applied.server)
        // The person reads the result as it came; the model, now and in later turns, gets it marked as outside data.
        const marked = `${said}\n${wrapUntrusted(applied.output)}`
        external = { reply: `${said}\n\n${fenced(applied.output || '(nothing)')}`, plain: `${said}\n${applied.output || '(nothing)'}`, marked }
        return { reply: external.reply, transcriptContent: marked, rawResult: applied.output, toModel: marked }
      },
      describe: (applied) => ((applied as { kind: string }).kind === 'web' ? `${(applied as unknown as PendingWebRecord).tool}(${(applied as unknown as PendingWebRecord).input})` : appliedToolCallLabel(applied)),
      record: (applied) => {
        // A command's or outside tool's output goes into the conversation, with or without a tool loop to resume.
        if (applied.kind === 'shell') this.agentLoop.noteToolOutput(sessionId, 'run_shell_command')
        if (applied.kind === 'external') this.agentLoop.noteToolOutput(sessionId, `ext_${applied.tool}`)
        // An email only some got: the person is told so ahead of whatever the resumed loop goes on to say.
        if (applied.kind === 'email' && (applied as { partial?: PartialDelivery }).partial) {
          const report = appliedActionReply(applied as Parameters<typeof appliedActionReply>[0])
          external = { reply: report, plain: report, marked: report }
        }
        const thisAction = describeAppliedAction(applied)
        if (thisAction) this.ledger.record(thisAction, applied.kind === 'write' ? `${thisAction}:\n${formatWriteDiff((applied as { previousContent?: string }).previousContent, (applied as { content: string }).content, AUDIT_DIFF_MAX_LINES)}` : thisAction)
        if (applied.kind === 'shell' && applied.execution) this.ledger.recordCommandOutput(applied.command, applied.execution.output ?? '')
        return thisAction
      },
      continueLoop: async (loop, toolResult, actionsSoFar, usage) => {
        const loopResult = await this.agentLoop.resumeToolLoop(loop, toolResult, resume.onToken, resume.onToolStep, usage, actionsSoFar)
        if (loopResult.kind === 'final') {
          const reply = external ? `${external.reply}\n\n${loopResult.content}` : loopResult.content
          const kept = external ? `${external.marked}\n\n${loopResult.content}` : loopResult.content
          return { kind: 'final', content: kept, build: (u) => ({ status: 'ok', reply, usage: u, sources: loopResult.sources.length > 0 ? loopResult.sources : undefined }) }
        }
        return {
          kind: 'pause',
          build: async () => {
            // The next step waits for a yes: the first answer goes with what is asked, and into the conversation.
            if (external) await this.session.appendTranscriptMessage(loop.sessionId, transcriptKey, { role: 'assistant', content: external.marked })
            // What is being asked leads the card; the earlier answer, another server's words, follows it.
            const earlier = external ? `\n\n${external.plain}` : ''
            const paused: AssistantTurnResult = resume.handleLoopPause
              ? await resume.handleLoopPause(loopResult)
              : loopResult.kind === 'needs_approval'
                ? { status: 'needs_approval', reply: null, reason: loopResult.reason, riskLevel: 'HIGH', pendingActionId: loopResult.pendingActionId, pendingActionKind: loopResult.pendingActionKind }
                : { status: 'escalated', reply: null, reason: loopResult.reason, riskLevel: 'HIGH' }
            return paused.status === 'needs_approval' ? { ...paused, reason: `${paused.reason}${earlier}` } : paused
          },
        }
      },
      chain: (sessionId) => this.ledger.chain(sessionId),
      done: (reply, usage) => ({ status: 'ok', reply, usage }),
      declinedDone: (reply) => ({ status: 'ok', reply }),
      // The message only: a stack trace says nothing to the person at the screen.
      reportError: (message, err) => console.error(message, err instanceof Error ? err.message : err),
      logged: loggedToolResult,
    }
  }

  /** A command's output as the reply and the transcript carry it (the shared `explainShellOutput`, parts.shell_output_reply): this service supplies the injection check, the history, the synthesis call and its wording. */
  private explainShellOutput(
    applied: { command: string; execution: { output?: string } },
    ctx: { sessionId: string; transcriptKey: string; userMessage: string; durationMs: number | undefined; continuing: boolean; usage: (u: TokenUsage) => void },
  ): Promise<{ reply: string; transcriptContent: string; rawResult: string }> {
    return explainShellOutput(
      {
        networkDenied: !this.shellTools?.networkAllowlist?.length,
        looksLikeNetworkRequest: commandLooksLikeNetworkRequest,
        markNetworkDenied: (sessionId) => this.ledger.markNetworkDenied(sessionId),
        detectInjection: (output, usage) => detectInjectionLikelyWithLLM(output, this.llmClient, this.model(), usage),
        history: async (key, userMessage) => recentTranscriptHistory((await this.memory.get(key)) as { role: string; content: string }[] | undefined, userMessage),
        callModel: (messages, usage) => this.llmClient.callChatSync(messages, { model: this.model(), onUsage: usage }),
        looksLikeToolCall: looksLikeUnparsedToolCall,
        systemPrompt: SYNTHESIS_SYSTEM_PROMPT,
      },
      applied,
      ctx,
    )
  }

  /** The workspace staged actions live in, with its record of one of them. */
  private stagedAt(): { backend: FsBackend; root: string } | undefined {
    const backend = this.fileTools?.backend ?? this.shellTools?.backend ?? this.actionTools?.backend ?? this.agentLoop.externalTools?.backend
    const root = this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot ?? this.agentLoop.externalTools?.workspaceRoot
    return backend && root ? { backend, root } : undefined
  }

  async stagedRecord(id: string): Promise<PendingActionRecord | undefined> {
    const web = await this.pendingWeb(id)
    if (web) return web
    const w = this.stagedAt()
    return w && loadPendingAction(w.backend, w.root, id)
  }

  /** The whole change of a staged write, for a surface that shows its question shortened; undefined for anything else. */
  async stagedWriteInFull(id: string): Promise<string | undefined> {
    const w = this.stagedAt()
    const record = await this.stagedRecord(id)
    if (!w || record?.kind !== 'write') return undefined
    return formatWriteDiff(await readCurrentFileContent(w.backend, w.root, record.path), record.content, Number.MAX_SAFE_INTEGER)
  }

  /** The question of a staged action with a write's change shown whole; any other question is complete already. */
  async wholeApprovalReason(id: string, reason: string): Promise<string> {
    const w = this.stagedAt()
    const record = await this.stagedRecord(id).catch(() => undefined)
    if (!w || record?.kind !== 'write') return reason
    const previous = await readCurrentFileContent(w.backend, w.root, record.path)
    return withWholeWrite(reason, formatWriteDiff(previous, record.content), formatWriteDiff(previous, record.content, Number.MAX_SAFE_INTEGER))
  }

  async discardStaged(id: string): Promise<void> {
    await this.memory.delete(webPendingKey(id))
    const w = this.stagedAt()
    if (w) await discardPendingAction(w.backend, w.root, id)
  }

  /** The question of a staged record, built from what would run (a write against the file as it is now). */
  async stagedReason(record: PendingActionRecord): Promise<string> {
    const w = this.stagedAt()
    switch (record.kind) {
      case 'write':
        return `Proposes writing to "${record.path}":\n${formatWriteDiff(w ? await readCurrentFileContent(w.backend, w.root, record.path) : undefined, record.content)}`
      case 'shell':
        return shellApprovalReason(record.command, record.cwd)
      case 'email':
        return formatEmailApprovalReason(record)
      case 'external':
        return externalApprovalReason(record)
      case 'reminder':
        return reminderApprovalReason(record)
      case 'web':
        return webApprovalReason(record.tool, JSON.parse(record.input) as Record<string, unknown>)
      case 'revert': {
        const parts: string[] = []
        if (record.restore.length > 0) parts.push(`restore ${record.restore.map((r) => `"${r.path}"`).join(', ')}`)
        if (record.remove.length > 0) parts.push(`remove ${record.remove.map((p) => `"${p}"`).join(', ')}`)
        return `Reverting an earlier action: will ${parts.join(' and ')}.`
      }
    }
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
        show: { writeDiff: (next, previous) => formatWriteDiff(previous, (next as { content: string }).content), emailBody: (body) => body, mayLeaveWorkspace: commandMayLeaveWorkspace },
        log: (sid, content) => this.onDebugLog?.({ kind: 'approval_request', sessionId: sid, content }),
        // The message only: a stack trace says nothing to the person at the screen.
        reportError: (message, err) => console.error(message, err instanceof Error ? err.message : err),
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
