/**
 * The session-state port and the session commands as view data.
 *
 * A terminal (or any other surface) keeps a small mutable record of what the last turn left behind: its trace, sources,
 * plan status, a plan waiting for approval, usage, tool steps and the reason there is no trace. The commands that read or
 * reset that record (/why, /layers, /sources, /steps, /plan, /clear, /undo, /undo-action, /checkpoint, /status, /export,
 * /cost, /memory, /search, /goals, /doctor) are decided here and return text to show, or a small typed request the
 * surface carries out (write a file, ask a question, open a pane). The surface keeps reading a line, asking and drawing.
 *
 * Pure over its ports: no node:* and no DOM imports. The trace, source, plan and usage types belong to the app and are
 * type parameters; nothing here knows them.
 */
import { draftToAnswer, emptyDraft, orderedOptions, type AnswerLike, type QuestionDraft } from './ask-answers'

/** A tool call a turn made; only what /undo needs to warn about a reminder it cannot take back. */
export interface SessionToolStepLike {
  tool: string
  input: Record<string, unknown>
}

/** A plan staged for approval and not yet decided, with the message that started it. */
export interface PendingPlanApproval<Snapshot> {
  id: string
  message: string
  snapshot: Snapshot | undefined
}

/** What the last turn left behind. Fields are plain and mutable: the surface reads them and the functions below change them. */
export interface SessionState<Trace = unknown, Sources = unknown, Claim = unknown, PlanStatus = unknown, Snapshot = unknown, Usage = unknown, Step extends SessionToolStepLike = SessionToolStepLike> {
  lastTrace: Trace | undefined
  lastSources: Sources | undefined
  lastAnswerClaim: Claim | undefined
  lastPlanStatus: PlanStatus | undefined
  /** Cleared the moment a decision is dispatched. */
  pendingPlanApproval: PendingPlanApproval<Snapshot> | undefined
  lastTurnUsage: Usage | undefined
  lastTurnToolSteps: Step[]
  /** Why the last turn has no trace (declined, escalated, fast path); cleared whenever a turn produces a trace and on /clear. */
  lastNoTraceReason: string | undefined
}

/** A fresh, empty session state. */
export function createSessionState<Trace = unknown, Sources = unknown, Claim = unknown, PlanStatus = unknown, Snapshot = unknown, Usage = unknown, Step extends SessionToolStepLike = SessionToolStepLike>(): SessionState<Trace, Sources, Claim, PlanStatus, Snapshot, Usage, Step> {
  return {
    lastTrace: undefined,
    lastSources: undefined,
    lastAnswerClaim: undefined,
    lastPlanStatus: undefined,
    pendingPlanApproval: undefined,
    lastTurnUsage: undefined,
    lastTurnToolSteps: [],
    lastNoTraceReason: undefined,
  }
}

/** A new turn starts: the tool steps of the earlier one are no longer "the last turn's". */
export function beginTurn(state: SessionState<any, any, any, any, any, any, any>): void {
  state.lastTurnToolSteps = []
}

/** The turn ended without a trace (declined, escalated, resolved a staged action): /why and /layers say why instead of showing an older turn. */
export function noteNoTrace(state: SessionState<any, any, any, any, any, any, any>, reason: string | undefined): void {
  state.lastTrace = undefined
  state.lastNoTraceReason = reason
}

/** What a finished turn's result gives the record. The fields are those of the app's turn result. */
export interface TurnResultLike<Trace, Sources, Claim, PlanStatus, Usage> {
  harnessSkipped?: boolean
  trace?: Trace
  answerClaim?: Claim
  sources?: Sources
  planStatus?: PlanStatus
  usage?: Usage
}

/**
 * Records a reply turn. A resolved staged action (`pendingActionId` given) never ran the per-turn harness and never touches
 * plan state, so the caller's own trace reason and the last plan stay. A fast-path turn keeps the last plan unless it
 * reports a plan status (the plan-drafting path does).
 */
export function recordTurnResult<Trace, Sources, Claim, PlanStatus, Usage>(
  state: SessionState<Trace, Sources, Claim, PlanStatus, any, Usage, any>,
  result: TurnResultLike<Trace, Sources, Claim, PlanStatus, Usage>,
  options: { pendingActionId?: string; fastPathReason: string; price(usage: Usage): Usage },
): void {
  if (!options.pendingActionId) {
    state.lastTrace = result.harnessSkipped ? undefined : result.trace
    state.lastAnswerClaim = result.answerClaim
    state.lastNoTraceReason = result.harnessSkipped ? options.fastPathReason : undefined
  }
  state.lastSources = result.sources
  if (!options.pendingActionId && (!result.harnessSkipped || result.planStatus)) state.lastPlanStatus = result.planStatus
  state.lastTurnUsage = result.usage ? options.price(result.usage) : undefined
}

/** /clear and /new: the display state describes the old conversation. The approval memory is the surface's own and is cleared by it. */
export function resetForNewSession(state: SessionState<any, any, any, any, any, any, any>): void {
  state.lastTrace = undefined
  state.lastSources = undefined
  state.lastPlanStatus = undefined
  state.pendingPlanApproval = undefined
  state.lastTurnUsage = undefined
  state.lastNoTraceReason = undefined
}

/** The five explainers every surface shows from the same input. */
export interface ExplainInput<Trace, Sources, Claim, PlanStatus, Step, Injection> {
  trace: Trace | undefined
  noTraceReason: string | undefined
  answerClaim: Claim | undefined
  memoryInjection: Injection
  sources: Sources | undefined
  toolSteps: Step[]
  planStatus: PlanStatus | undefined
}

/** What the last turn left behind, in the shape the explainers take. */
export function explainInputOf<Trace, Sources, Claim, PlanStatus, Step extends SessionToolStepLike, Injection>(
  state: SessionState<Trace, Sources, Claim, PlanStatus, any, any, Step>,
  memoryInjection: Injection,
): ExplainInput<Trace, Sources, Claim, PlanStatus, Step, Injection> {
  return {
    trace: state.lastTrace,
    noTraceReason: state.lastNoTraceReason,
    answerClaim: state.lastAnswerClaim,
    memoryInjection,
    sources: state.lastSources,
    toolSteps: state.lastTurnToolSteps,
    planStatus: state.lastPlanStatus,
  }
}

/** The lines an explainer returns, as the block shown: a blank line before and after. */
export function explainBlock(lines: readonly string[]): string {
  return `\n${lines.join('\n')}\n`
}

/** The plan shown when nothing is staged: with no drafted plan the explainer words it (and says whether goal tasks were worked); with one, a marker line first so a screen can draw it as a box. */
export function planBlock(state: SessionState<any, any, any, any, any, any, any>, explain: (goalGraph?: unknown) => string[], marker: string, goalGraph?: unknown): string {
  if (!state.lastPlanStatus) return explainBlock(explain(goalGraph))
  return explainBlock([marker, ...explain()])
}

/** What a staged plan shows: its template, criteria, why, the tasks with their risk and any review notes. */
export interface PlanSnapshotLike {
  templateName?: string | null
  successCriteria: string
  rationale?: string
  tasks: ReadonlyArray<{ id: string; riskLevel?: string; description: string }>
  reviewNotes?: readonly string[]
}

/** A plan ready for approval, as one block led by the marker line. */
export function planApprovalBlock(snapshot: PlanSnapshotLike, marker: string): string {
  const lines = [
    marker,
    `Plan ready for approval${snapshot.templateName ? `: ${snapshot.templateName}` : ' (custom plan)'}`,
    `Success criteria: ${snapshot.successCriteria}`,
    ...(snapshot.rationale ? [`Why: ${snapshot.rationale}`] : []),
    ...snapshot.tasks.map((task) => `  ${task.riskLevel === 'HIGH' ? '!' : task.riskLevel === 'MEDIUM' ? '·' : '○'} [${task.riskLevel ?? 'LOW'}] ${task.id} — ${task.description}`),
    ...(snapshot.reviewNotes && snapshot.reviewNotes.length > 0 ? ['Review notes:', ...snapshot.reviewNotes.map((note) => `  - ${note}`)] : []),
  ]
  return `\n${lines.join('\n')}\n`
}

/** The choices an approval prompt or a plan prompt offers, as keys and labels. */
export interface ChoiceOption {
  key: string
  label: string
}

/** What a typed plan decision is: the decision keys the plan service takes. */
export type PlanDecisionKey = 'approve' | 'approve_trusted' | 'approve_with_edits' | 'decline'

/** The "approve with edits" payload. */
export interface PlanEditsPayload {
  cancelTaskIds?: string[]
  editedTasks?: { id: string; description: string }[]
}

/**
 * Turns the two typed answers (ids to cancel, `id=new description` pairs) into the edits payload. Unknown task ids are
 * dropped with a note: the plan service fails the whole approval closed on an unknown id, so one typo would otherwise
 * re-stage the plan with a bare "could not apply" reason.
 */
export function parsePlanEdits(snapshot: PlanSnapshotLike, cancelRaw: string, editRaw: string): { edits: PlanEditsPayload; ignoredNote?: string } {
  const knownIds = new Set(snapshot.tasks.map((task) => task.id))
  const cancelTaskIds = cancelRaw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
  const parsedEdits = editRaw
    .split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const sep = pair.indexOf('=')
      return sep >= 0 ? { id: pair.slice(0, sep).trim(), description: pair.slice(sep + 1).trim() } : { id: pair, description: '' }
    })
  const validCancels = cancelTaskIds.filter((id) => knownIds.has(id))
  const validEdits = parsedEdits.filter((edit) => knownIds.has(edit.id) && edit.description)
  const unknown = [...cancelTaskIds.filter((id) => !knownIds.has(id)), ...parsedEdits.filter((e) => !knownIds.has(e.id)).map((e) => e.id)]
  return {
    edits: {
      ...(validCancels.length > 0 ? { cancelTaskIds: validCancels } : {}),
      ...(validEdits.length > 0 ? { editedTasks: validEdits } : {}),
    },
    ...(unknown.length > 0 ? { ignoredNote: `  [ignoring unknown task id(s): ${[...new Set(unknown)].join(', ')}]` } : {}),
  }
}

/** The two questions the edits prompt asks, in order. */
export const PLAN_EDIT_QUESTIONS = {
  cancel: 'Task ids to cancel (comma-separated, blank for none): ',
  edit: 'Edits as "id=new description" pairs separated by ";", e.g. t2=Reword this. (blank for none): ',
} as const

/** The decision a plan prompt's key stands for; anything but approve, edit and trust declines. */
export function planDecisionForKey(key: string): PlanDecisionKey {
  if (key === 't') return 'approve_trusted'
  if (key === 'e') return 'approve_with_edits'
  if (key === 'y') return 'approve'
  return 'decline'
}

/** How `/plan <words>` is routed. `graph` only when the plan graph view is on. */
export type PlanRoute = { kind: 'graph'; args: string[] } | { kind: 'sketch'; args: string[] } | { kind: 'approval'; sub: 'approve' | 'trust' | 'edit' | 'decline' } | { kind: 'show' }

export function routePlanCommand(args: readonly string[], graphEnabled: boolean): PlanRoute {
  const sub = args[0]
  if (sub === 'graph' && graphEnabled) return { kind: 'graph', args: args.slice(1) }
  if (sub === 'sketch') return { kind: 'sketch', args: args.slice(1) }
  if (sub === 'approve' || sub === 'trust' || sub === 'edit' || sub === 'decline') return { kind: 'approval', sub }
  return { kind: 'show' }
}

/** `/plan sketch <request>`: the usage line, or the request and the line to show while it runs. */
export function planSketchRequest(args: readonly string[]): { kind: 'usage'; text: string } | { kind: 'run'; request: string; intro: string } {
  const request = args.join(' ').trim()
  if (!request) return { kind: 'usage', text: '\nUsage: /plan sketch <request>\n' }
  return { kind: 'run', request, intro: '\nSketching a plan (read-only grounding only, nothing staged)...\n' }
}

/** The sketch's reply as the line shown: marked as an assistant reply so a screen renders its markdown. */
export function planSketchReply(reply: string | null | undefined): string {
  return `Aielia> ${reply ?? '(no reply)'}\n`
}

/** What `/plan approve|trust|edit|decline` does with the plan waiting for a decision. */
export type PlanCommandOutcome<Snapshot> =
  | { kind: 'none'; text: string }
  | { kind: 'unavailable'; text: string }
  | { kind: 'decide'; id: string; message: string; snapshot: Snapshot | undefined; decision: PlanDecisionKey; needsEdits: boolean }

export function resolvePlanCommand<Snapshot>(state: SessionState<any, any, any, any, Snapshot, any, any>, sub: 'approve' | 'trust' | 'edit' | 'decline'): PlanCommandOutcome<Snapshot> {
  const pending = state.pendingPlanApproval
  if (!pending) return { kind: 'none', text: '\nNo plan is awaiting approval.\n' }
  const { id, message, snapshot } = pending
  if (sub === 'edit' && !snapshot) return { kind: 'unavailable', text: '\n[tasks unavailable for editing — /plan approve or /plan decline]\n' }
  const decision: PlanDecisionKey = sub === 'approve' ? 'approve' : sub === 'trust' ? 'approve_trusted' : sub === 'edit' ? 'approve_with_edits' : 'decline'
  return { kind: 'decide', id, message, snapshot, decision, needsEdits: sub === 'edit' }
}

/** A decision is being dispatched: nothing is pending any more and there is no trace for the turn it starts. */
export function beginPlanDecision(state: SessionState<any, any, any, any, any, any, any>, noTraceReason: string): void {
  state.pendingPlanApproval = undefined
  state.lastTrace = undefined
  state.lastNoTraceReason = noTraceReason
}

/** A plan staged for approval: kept so the plan commands can resolve it after the turn returned control, and no trace for it. */
export function stagePlanApproval<Snapshot>(state: SessionState<any, any, any, any, Snapshot, any, any>, pending: PendingPlanApproval<Snapshot>, noTraceReason: string): void {
  state.pendingPlanApproval = pending
  state.lastTrace = undefined
  state.lastNoTraceReason = noTraceReason
}

/** A drawn node of the plan graph; only what the fallback listing reads. */
export interface PlanGraphNodeLike {
  id: string
  status: string
  label: string
  deps: readonly string[]
}

/** What a graph renderer answers (the plan viewer's `renderPlan`). */
export type PlanRenderLike = { ok: false; message: string } | { ok: true; fits: boolean; lines: string[] }

export function planGraphMissingText(threadId: string | undefined): string {
  return threadId ? `\nNo plan graph for thread "${threadId}".\n` : '\nNo active plan for this session.\n'
}

export function planGraphUnavailableText(message: string): string {
  return `\n[plan graph unavailable: ${message}] showing the checklist instead.`
}

/** A static (non-pane) render: the lines to print in order, and whether the checklist should be shown instead. */
export function planGraphStaticView(nodes: readonly PlanGraphNodeLike[], result: PlanRenderLike, cols: number): { blocks: string[]; checklist: boolean } {
  if (!result.ok) return { blocks: [planGraphUnavailableText(result.message)], checklist: true }
  if (!result.fits) {
    return {
      blocks: [
        `\n[plan graph is wider than ${cols} columns] dependency list:\n`,
        ...nodes.map((n) => `  [${n.status}] ${n.id} — ${n.label}${n.deps.length ? `  (after: ${n.deps.join(', ')})` : ''}`),
        '',
      ],
      checklist: false,
    }
  }
  return { blocks: [`\n${result.lines.join('\n')}\n`], checklist: false }
}

/** A graph narrowed to one goal thread (node ids are `<thread>__<task>`); nothing when nothing is left to draw. */
export function narrowPlanNodes<N extends { id: string }>(nodes: readonly N[], threadId: string | undefined): N[] | undefined {
  const kept = threadId ? nodes.filter((n) => n.id.startsWith(`${threadId}__`)) : [...nodes]
  return kept.length ? kept : undefined
}

/** `/checkpoint` and `/checkpoint clear` over the assistant's checkpoint calls. */
export interface CheckpointPorts {
  clear(): Promise<{ cleared: boolean; stepsUsed?: number; currentNode?: string }>
  status(): Promise<{ present: boolean; stepsUsed?: number; currentNode?: string; failedResumeAttempts: number }>
}

export async function runCheckpointCommand(args: readonly string[], ports: CheckpointPorts): Promise<string> {
  if (args[0] === 'clear') {
    const result = await ports.clear()
    return result.cleared
      ? `\n✓ Cleared the stuck checkpoint (was at step ${result.stepsUsed}, node "${result.currentNode}"). Conversation history is untouched — your next message starts a fresh harness run.\n`
      : '\nNo checkpoint to clear — the last turn either completed normally or there was nothing in progress.\n'
  }
  const status = await ports.status()
  if (!status.present) return '\nNo checkpoint present — the last turn completed normally or there was nothing in progress.\n'
  const attemptsNote = status.failedResumeAttempts > 0 ? ` — failed to resume ${status.failedResumeAttempts} time${status.failedResumeAttempts === 1 ? '' : 's'} in a row so far` : ''
  return (
    `\nA checkpoint is present: step ${status.stepsUsed}, last node "${status.currentNode}"${attemptsNote}.\n` +
    `Your next message will try to resume it automatically. Run /checkpoint clear to discard it and start fresh instead.\n`
  )
}

/** `/status`: the settings listing plus the session facts. The listing's own inputs (settings, pins) are the port's. */
export interface StatusPorts<Entries> {
  transcriptLength(): Promise<number>
  undoLogEntries(): Promise<Entries>
  spendCapLine(): Promise<string | undefined>
  format(info: { transcriptLength: number; planActive: boolean; undoLogEntries: Entries; spendCapLine: string | undefined }): string
}

export async function runStatusCommand<Entries>(state: SessionState<any, any, any, any, any, any, any>, ports: StatusPorts<Entries>): Promise<string> {
  const transcriptLength = await ports.transcriptLength()
  const undoLogEntries = await ports.undoLogEntries()
  const spendCapLine = await ports.spendCapLine()
  return `\n${ports.format({ transcriptLength, planActive: state.lastPlanStatus !== undefined, undoLogEntries, spendCapLine })}\n`
}

/** A file the surface writes for `/export` or `/memory export`. */
export interface FileExportRequest {
  kind: 'write'
  path: string
  content: () => string
  /** Shown after a successful write. */
  doneText: string
}

/** The path an export goes to: the whole remainder of the line (a name with spaces stays whole), else the default name, resolved against the working folder. */
export function exportPath(args: readonly string[], cwd: string, defaultName: () => string, resolve: (cwd: string, name: string) => string): string {
  // A path copied as a path often comes in quotes (Windows "Copy as path"); they are not part of the name.
  const typed = args.join(' ').replace(/^(["'])(.+)\1$/, '$2')
  return resolve(cwd, args.length > 0 ? typed : defaultName())
}

/** `/export`: nothing to write for an empty transcript; else the file and its confirmation text. */
export function planTranscriptExport(count: number, path: string, content: () => string): { kind: 'nothing'; text: string } | FileExportRequest {
  if (count === 0) return { kind: 'nothing', text: '\nNothing to export yet.\n' }
  return { kind: 'write', path, content, doneText: `\n✓ Exported ${count} message${count === 1 ? '' : 's'} to ${path}\n` }
}

/** `/memory export`: the learned memory as one file. */
export function planMemoryExport(path: string, content: () => string): FileExportRequest {
  return { kind: 'write', path, content, doneText: `\n✓ Exported learned memory to ${path}\n` }
}

/** A failed write is reported, not thrown. */
export function exportFailedText(message: string): string {
  return `\n[error] ${message}\n`
}

/** `/undo`: removes the last exchange from the conversation history. */
export interface UndoPorts<Transcript> {
  transcript(): Promise<Transcript>
  plan(transcript: Transcript): { nothingToUndo: boolean; wasPendingApproval?: boolean }
  undoLast(): Promise<{ undone: boolean }>
}

export async function runUndoCommand<Transcript>(state: SessionState<any, any, any, any, any, any, SessionToolStepLike>, ports: UndoPorts<Transcript>): Promise<string> {
  const plan = ports.plan(await ports.transcript())
  if (plan.nothingToUndo) return '\nNothing to undo.\n'
  const { wasPendingApproval } = plan
  const undoneReminders = state.lastTurnToolSteps.filter((s) => s.tool === 'create_reminder')
  const result = await ports.undoLast()
  if (!result.undone) return (result as { inProgress?: boolean }).inProgress ? '\nA request in this chat is being carried out right now, so nothing was undone. Try again when it has finished.\n' : '\nNothing to undo.\n'
  // The display state described the now-undone turn; there is no cheap way to recover the exact prior turn's trace.
  state.lastTrace = undefined
  state.lastSources = undefined
  state.lastPlanStatus = undefined
  state.lastTurnToolSteps = []
  const caveat =
    undoneReminders.length > 0
      ? ` Note: ${undoneReminders.length === 1 ? 'a reminder' : `${undoneReminders.length} reminders`} created in that exchange (${undoneReminders.map((s) => `"${s.input.text}"`).join(', ')}) ${undoneReminders.length === 1 ? 'is' : 'are'} still active — /undo only removes chat history, not that side effect.`
      : ''
  return `\n✓ Removed ${wasPendingApproval ? 'the pending message awaiting approval' : 'the last exchange (1 user message, 1 assistant reply)'}.${caveat}\n`
}

/** `/undo-action [id]`: list what can be reverted, or stage a revert for the surface to confirm. */
export interface UndoActionPorts<Entries> {
  /** The typed request: a listing or one entry. */
  parse(args: readonly string[]): { kind: 'list' } | { kind: 'stage'; id: string }
  list(): Promise<Entries>
  formatListing(entries: Entries): string
  stage(id: string): Promise<{ status: string; message?: string; reason?: string; pendingActionId?: string }>
}

export type UndoActionOutcome = { kind: 'text'; text: string } | { kind: 'confirm'; header: string; question: string; pendingActionId: string | undefined }

export async function runUndoActionCommand<Entries>(args: readonly string[], ports: UndoActionPorts<Entries>): Promise<UndoActionOutcome> {
  const command = ports.parse(args)
  if (command.kind === 'list') return { kind: 'text', text: `\n${ports.formatListing(await ports.list())}\n` }
  const staged = await ports.stage(command.id)
  if (staged.status === 'error') return { kind: 'text', text: `\n✗ ${staged.message}\n` }
  return { kind: 'confirm', header: `\n[needs approval — revert] ${staged.reason}`, question: 'Apply this revert? (y/N) ', pendingActionId: staged.pendingActionId }
}

/** `/cost`. */
export interface CostPorts<Spend, Usage> {
  spendCapLine(): Promise<string | undefined>
  spendState(): Promise<Spend>
  format(info: { lastTurn: Usage | undefined; session: { inputTokens: number; outputTokens: number; costUsd: number }; spendCapLine: string | undefined }): string
}

export async function runCostCommand<Spend extends { cumulativeInputTokens: number; cumulativeOutputTokens: number; cumulativeCostUsd: number }, Usage>(
  state: SessionState<any, any, any, any, any, Usage, any>,
  ports: CostPorts<Spend, Usage>,
): Promise<string> {
  const spendCapLine = await ports.spendCapLine()
  // "This session" comes from the persisted spend ledger, the same cross-turn store the cap line is drawn from.
  const spend = await ports.spendState()
  const session = { inputTokens: spend.cumulativeInputTokens, outputTokens: spend.cumulativeOutputTokens, costUsd: spend.cumulativeCostUsd }
  return `\n${ports.format({ lastTurn: state.lastTurnUsage, session, spendCapLine })}\n`
}

/** `/memory` with no words: the status, the summary and a line about stored session digests. */
export interface MemoryShowPorts<Summary, Status> {
  summary(): Promise<Summary>
  digestCount(): Promise<number>
  status(): Promise<Status>
  formatStatus(status: Status): string
  formatSummary(summary: Summary): string
}

export async function runMemoryShow<Summary, Status>(ports: MemoryShowPorts<Summary, Status>): Promise<string> {
  const summary = await ports.summary()
  const digests = await ports.digestCount()
  const digestLine = digests > 0 ? `\nSession digests stored: ${digests} (/memory forget digest [id] erases them; /memory export includes them).\n` : ''
  return `\n${ports.formatStatus(await ports.status())}\n\n${ports.formatSummary(summary)}\n${digestLine}`
}

/** `/search <query>`: a query with no text is the usage line. */
export async function runSearchCommand<Hits>(args: readonly string[], ports: { search(query: string): Promise<Hits>; format(hits: Hits, query: string): string }): Promise<string> {
  const query = args.join(' ')
  if (!query.trim()) return '\nUsage: /search <query>\n'
  return `\n${ports.format(await ports.search(query), query)}\n`
}

/** `/goals`: a pure read of the goal threads this session. */
export async function runGoalsCommand<State>(ports: { state(): Promise<State>; format(state: State): string }): Promise<string> {
  return `\n${ports.format(await ports.state())}\n`
}

/** `/doctor`: the checks are the surface's; the report is the shared one. */
export async function runDoctorCommand<Check>(ports: { checks(): Promise<Check[]>; format(checks: Check[]): string }): Promise<string> {
  return `\n${ports.format(await ports.checks())}\n`
}

// ── clarification prompts, approval answers and the line a finished turn ends with (decision logic of a terminal turn loop; the reading and printing stay the surface's) ──

/** The question fields the typed clarification loop reads. */
export interface ClarificationQuestionLike {
  id: string
  question: string
  allowMultiple?: boolean
  allowFreeText?: boolean
  options?: { label: string; description?: string; recommended?: boolean }[]
}

/** Where the typed clarification loop stands: each question's draft and the question shown. */
export interface ClarificationState {
  drafts: ReadonlyMap<string, QuestionDraft>
  index: number
}

/** What one typed token asks the loop to do next. */
export type ClarificationStep =
  | { kind: 'say'; text: string; state: ClarificationState }
  | { kind: 'submit'; answers: AnswerLike[] }
  | { kind: 'ask_other'; state: ClarificationState }
  | { kind: 'ask_note'; optionNumber: number; state: ClarificationState }

export function initialClarification(questions: readonly ClarificationQuestionLike[]): ClarificationState {
  return { drafts: new Map(questions.map((q) => [q.id, emptyDraft()])), index: 0 }
}

/**
 * Reads one typed token (`s` submit, `b` back, `n` next, `o` other, `e<n>` note on a picked option, `t<n>` or `<n>` toggle or pick) and says what to do:
 * print a line, send the answers, or ask for free text or a note (then `withFreeText` / `withNote` fold the reply in).
 */
export function stepClarification(questions: readonly ClarificationQuestionLike[], state: ClarificationState, token: string): ClarificationStep {
  const question = questions[state.index]
  const draft = state.drafts.get(question.id)!
  const lower = token.toLowerCase()
  const withDraft = (next: QuestionDraft): ClarificationState => ({ ...state, drafts: new Map(state.drafts).set(question.id, next) })
  if (lower === 's' || lower === 'submit') {
    const answers = questions.map((q) => draftToAnswer(q.id, state.drafts.get(q.id)!))
    const missing = questions.filter((_q, i) => answers[i] === null)
    if (missing.length > 0) return { kind: 'say', text: `\nStill need an answer for: ${missing.map((q) => q.question).join('; ')}\n`, state }
    return { kind: 'submit', answers: answers as AnswerLike[] }
  }
  if (lower === 'b' && questions.length > 1) return { kind: 'say', text: '', state: { ...state, index: Math.max(0, state.index - 1) } }
  if (lower === 'n' && questions.length > 1) return { kind: 'say', text: '', state: { ...state, index: Math.min(questions.length - 1, state.index + 1) } }
  if (lower === 'o') {
    if (question.allowFreeText === false) return { kind: 'say', text: '\nThis question does not accept a free-text answer.\n', state }
    return { kind: 'ask_other', state }
  }
  const editMatch = /^e(\d+)$/i.exec(token)
  if (editMatch) {
    const option = orderedOptions(question)[Number(editMatch[1]) - 1]
    if (!option) return { kind: 'say', text: `\nNo option ${editMatch[1]}.\n`, state }
    if (!draft.selectedLabels.includes(option.label)) return { kind: 'say', text: `\nSelect option ${editMatch[1]} first, then add a note with e${editMatch[1]}.\n`, state }
    return { kind: 'ask_note', optionNumber: Number(editMatch[1]), state }
  }
  const toggleMatch = /^t(\d+)$/i.exec(token) ?? /^(\d+)$/.exec(token)
  if (toggleMatch) {
    const option = orderedOptions(question)[Number(toggleMatch[1]) - 1]
    if (!option) return { kind: 'say', text: `\nNo option ${toggleMatch[1]}.\n`, state }
    if (question.allowMultiple) {
      const already = draft.selectedLabels.includes(option.label)
      return { kind: 'say', text: '', state: withDraft({ ...draft, selectedLabels: already ? draft.selectedLabels.filter((l) => l !== option.label) : [...draft.selectedLabels, option.label], freeText: '' }) }
    }
    return { kind: 'say', text: '', state: withDraft({ ...draft, selectedLabels: [option.label], freeText: '' }) }
  }
  return { kind: 'say', text: `\nUnrecognized input "${token}".\n`, state }
}

/** The typed free-text answer folded in (replacing any pick), or a line to print when it is blank. */
export function withFreeText(questions: readonly ClarificationQuestionLike[], state: ClarificationState, text: string): { text?: string; state: ClarificationState } {
  if (!text.trim()) return { text: '\nEmpty answer ignored.\n', state }
  const id = questions[state.index].id
  return { state: { ...state, drafts: new Map(state.drafts).set(id, { selectedLabels: [], editText: '', freeText: text.trim() }) } }
}

/** The typed note folded into the current question's draft. */
export function withNote(questions: readonly ClarificationQuestionLike[], state: ClarificationState, note: string): ClarificationState {
  const id = questions[state.index].id
  return { ...state, drafts: new Map(state.drafts).set(id, { ...state.drafts.get(id)!, editText: note.trim() }) }
}

/** The approval options offered: "don't ask again" (key `a`) only when the request has a scope to remember. */
export function approvalChoices<O extends { key: string }>(all: readonly O[], hasScope: boolean): O[] {
  return hasScope ? [...all] : all.filter((o) => o.key !== 'a')
}

/** What a chosen approval key means: whether to go ahead, and whether to remember the scope. A remembered choice needs a scope. */
export function approvalOutcome(key: string, hasScope: boolean): { confirmed: boolean; remember: boolean } {
  return { confirmed: key === 'y' || (hasScope && key === 'a'), remember: key === 'a' }
}

/** What the end of a finished turn shows besides the reply. */
export interface TurnHintsLike {
  sourcesCount?: number
  planCompletionPct?: number
  contradictionNotice?: string
  reviewNotice?: string
  auditNotice?: string
  pausedNote?: string
  nextSteps?: unknown
}

export interface TurnFooter {
  pausedNoteText: string
  riskSuffix: string
  sourcesHint: string
  planHint: string
  contradictionNotice: string
  reviewNotice: string
  nextStepsBlock: string
}

/** The pieces that follow a reply: risk, sources and plan hints, the notices as their own paragraphs, the next steps under the reply. */
export function turnFooter(hints: TurnHintsLike, riskLevel: string | undefined, formatNextSteps: (steps: never) => string): TurnFooter {
  return {
    pausedNoteText: hints.pausedNote ? `\n\n${hints.pausedNote}` : '',
    riskSuffix: riskLevel && riskLevel !== 'LOW' ? ` [risk: ${riskLevel}]` : '',
    sourcesHint: hints.sourcesCount ? ` (${hints.sourcesCount} source${hints.sourcesCount > 1 ? 's' : ''} — /sources)` : '',
    planHint: hints.planCompletionPct !== undefined ? ` (plan: ${hints.planCompletionPct.toFixed(0)}% — /plan)` : '',
    contradictionNotice: hints.contradictionNotice ? `\n\n${hints.contradictionNotice}` : '',
    reviewNotice: (hints.reviewNotice ? `\n\n${hints.reviewNotice}` : '') + (hints.auditNotice ? `\n\n${hints.auditNotice}` : ''),
    nextStepsBlock: hints.nextSteps ? `\n\n${formatNextSteps(hints.nextSteps as never)}` : '',
  }
}

/** The text after a reply that was already printed as it streamed. */
export function streamedTurnTail(footer: TurnFooter): string {
  const f = footer
  return `${f.pausedNoteText}${f.riskSuffix}${f.sourcesHint}${f.planHint}${f.contradictionNotice}${f.reviewNotice}${f.nextStepsBlock}\n\n`
}

/** The whole turn text when nothing streamed. */
export function plainTurnText(footer: TurnFooter, reply: string | null): string {
  const f = footer
  return `\nAielia>${f.riskSuffix} ${reply}${f.sourcesHint}${f.planHint}${f.contradictionNotice}${f.reviewNotice}${f.nextStepsBlock}\n`
}
