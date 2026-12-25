/**
 * The slash-command table of a line-based surface, over ports: which handler a command runs, in which order it asks the assistant,
 * the session record and the shared command handlers, and what is shown.
 *
 * The surface supplies what only it can: the assistant (read live, it may be rebuilt after a settings change), `say`, the file write,
 * the terminal size, the formatters and explainers of the app's own types, the settings store and the doctor's probes. Everything
 * that is a decision (the route of `/plan`, `/memory`, `/undo-action`, the order of reads, the checks a backend gets, the one
 * confirmation line of a revert, an export that fails being reported and not thrown) is here.
 *
 * Pure over its ports: no node:* and no DOM imports.
 */
import {
  exportFailedText,
  exportPath,
  explainBlock,
  noteNoTrace,
  planBlock,
  planGraphMissingText,
  planGraphStaticView,
  planGraphUnavailableText,
  planMemoryExport,
  planSketchReply,
  planSketchRequest,
  planTranscriptExport,
  resetForNewSession,
  routePlanCommand,
  runCheckpointCommand,
  runCostCommand,
  runDoctorCommand,
  runGoalsCommand,
  runMemoryShow,
  runSearchCommand,
  runStatusCommand,
  runUndoActionCommand,
  runUndoCommand,
  type FileExportRequest,
  type PlanRenderLike,
  type SessionState,
} from './session-handlers'
import {
  parseModelCommand,
  runConfigCommand,
  runLayersCommand,
  type ConfigCommandPorts,
  type LayersCommandPorts,
} from './command-handlers'
import { runMemoryCommand } from './memory-command'
import type { MemoryCommandPorts } from './memory-command'

type AnyFn = (...args: any[]) => any

/** What the handlers ask of the app's assistant; the app's own class fits. Read through a getter, because the assistant is rebuilt after a settings change. */
export interface CliAssistantPorts {
  clearSession: AnyFn
  clearCheckpoint: AnyFn
  getCheckpointStatus: AnyFn
  getTranscript: AnyFn
  listUndoLogEntries: AnyFn
  undoLastTurn: AnyFn
  stageUndoAction: AnyFn
  getMemorySummary: AnyFn
  listSessionDigests: AnyFn
  getMemoryStatus: AnyFn
  exportMemory: AnyFn
  confirmPendingFact: AnyFn
  rejectPendingFact: AnyFn
  forgetFact: AnyFn
  forgetDigests: AnyFn
  memoryEvents: AnyFn
  memoryHistory: AnyFn
  forgetArchivedFact: AnyFn
  restoreArchivedMemory: AnyFn
  listArchivedFacts: AnyFn
  restorableArchiveCount: AnyFn
  setMemoryEnabled: AnyFn
  undoMemoryChange: AnyFn
  acceptMemoryProposal: AnyFn
  dismissMemoryProposal: AnyFn
  consolidateMemory: AnyFn
  memoryProposals: AnyFn
  searchTranscript: AnyFn
  getGoalGraphState: AnyFn
  getSpendState: AnyFn
  sketchPlan: AnyFn
  getActiveProject: AnyFn
}

/** The turn driver's calls the handlers make. */
export interface CliHandlerDriver {
  handleTurn(message: string, approved?: boolean, pendingActionId?: string): Promise<void>
  handlePlanApprovalCommand(sub: 'approve' | 'trust' | 'edit' | 'decline'): Promise<void>
  printPlanApproval(snapshot: any): void
}

/** The probes `/doctor` runs: each a typed function that answers one check. Which of them run for which backend is decided here. */
export interface CliDoctorPorts {
  backend(): string
  proxyUrl(): string | undefined
  claudePath(): string
  workspaceRoot(): string
  enableShell(): boolean | undefined
  enableWeb(): boolean | undefined
  checkProxy(url: string | undefined): Promise<unknown>
  checkClaudeCli(path: string): Promise<unknown>
  checkWorkspaceRoot(root: string): Promise<unknown>
  checkDataDir(): Promise<unknown>
  checkMemory(status: unknown): unknown[]
  format(checks: any[]): string
}

export interface CliHandlerPorts {
  session: SessionState<any, any, any, any, any, any, any>
  say(text: string): void
  assistant(): CliAssistantPorts
  driver: CliHandlerDriver
  /** Marks a plan block for the surface's own drawing. */
  planLinePrefix: string
  helpText(): string
  explain: { why(): string[]; layers(): string[]; sources(): string[]; steps(): string[]; plan(goalGraph?: unknown): string[] }
  clearApprovalMemory(): void
  askYesNo(question: string): Promise<boolean>
  /** The session id the assistant keeps this conversation under. */
  sessionId: string
  priceUsage(usage: any): any
  planGraph: {
    enabled(): boolean
    /** The drawable nodes (live statuses overlaid) for one thread, or nothing to draw. */
    nodes(live: { id: string; status: string }[] | undefined, threadId: string | undefined): Promise<any[] | undefined>
    render(nodes: any[], options: { maxCols: number; color?: boolean }): PlanRenderLike & { ok: boolean }
    /** Set by a full-screen shell: opens its pane. Without it a static render is printed. */
    open?: ((nodes: any[]) => void) | undefined
    terminal(): { cols: number; color: boolean }
  }
  status: { format(info: any): string }
  spendCap: { limits(): { sessionCostLimitUsd?: number; sessionCallLimit?: number }; format(state: any, limits: { sessionCostLimitUsd?: number; sessionCallLimit?: number }): string | undefined }
  cost: { format(info: any): string }
  exports: {
    cwd(): string
    resolvePath(cwd: string, name: string): string
    defaultTranscriptName(): string
    defaultMemoryName(): string
    formatTranscript(transcript: any): string
    formatMemory(data: any): string
    writeFile(path: string, content: string): Promise<void>
    errorMessage(err: unknown): string
  }
  undo: { /** The line `/why` shows when the last thing was a staged revert. */ stagedRevertNote(approved: boolean): string; plan(transcript: any): { nothingToUndo: boolean; wasPendingApproval?: boolean }; parseAction(args: readonly string[]): any; formatListing(entries: any): string }
  memory: {
    auditLogEnabled(): boolean
    formatStatus(status: any): string
    formatSummary(summary: any): string
    format: MemoryCommandPorts['format']
  }
  search: { format(hits: any, query: string): string }
  goals: { format(state: any): string }
  doctor: CliDoctorPorts
  config: ConfigCommandPorts
  layers: LayersCommandPorts<any>
  model: { current(): string | undefined; defaultNote: string }
  project: { parse(args: readonly string[], current: string | undefined): { kind: 'show'; message: string } | { kind: 'clear' } | { kind: 'set'; project: string } }
  /** The text `/email` shows (the sample mailbox the CLI can reach). */
  email(args: string[]): Promise<string>
}

export type CliCommandTable = Record<string, (args: string[]) => void | Promise<void>>

/** Builds the dispatch table of the slash commands; the keys and their order are the surface's command list. */
export function createCliHandlers(ports: CliHandlerPorts): CliCommandTable {
  const { session, say, driver, sessionId } = ports
  const a = () => ports.assistant()

  const printPlan = (goalGraph?: unknown): void =>
    say(planBlock(session, (g) => ports.explain.plan(g), ports.planLinePrefix, goalGraph))

  async function planSketch(args: string[]): Promise<void> {
    const request = planSketchRequest(args)
    if (request.kind === 'usage') return say(request.text)
    say(request.intro)
    const result = await a().sketchPlan(sessionId, request.request)
    say(planSketchReply(result.reply))
    if (result.usage) session.lastTurnUsage = ports.priceUsage(result.usage)
  }

  async function planGraph(args: string[]): Promise<void> {
    const nodes = await ports.planGraph.nodes(undefined, args[0])
    if (!nodes) return say(planGraphMissingText(args[0]))
    if (ports.planGraph.open) {
      const probe = ports.planGraph.render(nodes, { maxCols: 80 })
      if (probe.ok) return ports.planGraph.open(nodes)
      say(planGraphUnavailableText((probe as { message: string }).message))
      return printPlan()
    }
    const { cols, color } = ports.planGraph.terminal()
    const view = planGraphStaticView(nodes, ports.planGraph.render(nodes, { maxCols: cols, color }), cols)
    for (const block of view.blocks) say(block)
    if (view.checklist) printPlan()
  }

  async function plan(args: string[]): Promise<void> {
    const route = routePlanCommand(args, ports.planGraph.enabled())
    switch (route.kind) {
      case 'graph': return planGraph(route.args)
      case 'sketch': return planSketch(route.args)
      case 'approval': return driver.handlePlanApprovalCommand(route.sub)
      case 'show': {
        // A plan staged for approval is what "/plan" shows while it is pending.
        if (session.pendingPlanApproval?.snapshot) return driver.printPlanApproval(session.pendingPlanApproval.snapshot)
        // No drafted plan, but the request may still have been worked as tracked goal tasks.
        printPlan(session.lastPlanStatus ? undefined : await a().getGoalGraphState(sessionId))
      }
    }
  }

  async function spendCapLine(): Promise<string | undefined> {
    const limits = ports.spendCap.limits()
    if (limits.sessionCostLimitUsd === undefined && limits.sessionCallLimit === undefined) return undefined
    return ports.spendCap.format(await a().getSpendState(sessionId), limits)
  }

  /** Carries out an export the shared handlers planned: a failed write is reported, not thrown. */
  async function carryOutExport(planned: { kind: 'nothing'; text: string } | FileExportRequest): Promise<void> {
    if (planned.kind === 'nothing') return say(planned.text)
    try {
      await ports.exports.writeFile(planned.path, planned.content())
      say(planned.doneText)
    } catch (err) {
      say(exportFailedText(ports.exports.errorMessage(err)))
    }
  }

  async function exportTranscript(args: string[]): Promise<void> {
    const e = ports.exports
    const transcript = await a().getTranscript(sessionId)
    await carryOutExport(planTranscriptExport(transcript.length, exportPath(args, e.cwd(), e.defaultTranscriptName, e.resolvePath), () => e.formatTranscript(transcript)))
  }

  async function exportMemory(args: string[]): Promise<void> {
    const e = ports.exports
    const data = await a().exportMemory(sessionId)
    await carryOutExport(planMemoryExport(exportPath(args, e.cwd(), e.defaultMemoryName, e.resolvePath), () => e.formatMemory(data)))
  }

  async function undoAction(args: string[]): Promise<void> {
    const outcome = await runUndoActionCommand(args, {
      parse: ports.undo.parseAction,
      list: () => a().listUndoLogEntries(),
      formatListing: ports.undo.formatListing,
      stage: (id) => a().stageUndoAction(id),
    })
    if (outcome.kind === 'text') return say(outcome.text)
    say(outcome.header)
    const confirmed = await ports.askYesNo(outcome.question)
    noteNoTrace(session, ports.undo.stagedRevertNote(confirmed))
    await driver.handleTurn('', confirmed, outcome.pendingActionId)
  }

  const memoryShow = (): Promise<string> =>
    runMemoryShow({
      summary: () => a().getMemorySummary(sessionId),
      digestCount: async () => (await a().listSessionDigests()).length,
      status: () => a().getMemoryStatus(sessionId),
      formatStatus: ports.memory.formatStatus,
      formatSummary: ports.memory.formatSummary,
    })

  async function memory(args: string[]): Promise<void> {
    const text = await runMemoryCommand(args, {
      exportMemory,
      show: memoryShow,
      confirmPendingFact: (selector) => a().confirmPendingFact(selector),
      rejectPendingFact: (selector) => a().rejectPendingFact(selector),
      forgetFact: (selector, erase) => a().forgetFact(selector, sessionId, erase),
      forgetDigests: (id) => a().forgetDigests(id),
      memoryEvents: (limit, filter) => a().memoryEvents(limit, filter),
      memoryHistory: () => a().memoryHistory(),
      memoryStatus: () => a().getMemoryStatus(sessionId),
      forgetArchivedFact: (selector) => a().forgetArchivedFact(selector),
      restoreArchivedMemory: (selector) => a().restoreArchivedMemory(selector, sessionId),
      listArchivedFacts: () => a().listArchivedFacts(),
      restorableArchiveCount: () => a().restorableArchiveCount(),
      setMemoryEnabled: (on) => a().setMemoryEnabled(on),
      undoMemoryChange: (selector) => a().undoMemoryChange(selector, sessionId),
      acceptMemoryProposal: (selector) => a().acceptMemoryProposal(selector, sessionId),
      dismissMemoryProposal: (selector) => a().dismissMemoryProposal(selector),
      consolidateMemory: () => a().consolidateMemory(sessionId),
      memoryProposals: () => a().memoryProposals(),
      auditLogEnabled: ports.memory.auditLogEnabled,
      format: ports.memory.format,
    })
    if (text !== undefined) say(text)
  }

  async function doctor(): Promise<void> {
    const d = ports.doctor
    say(
      await runDoctorCommand({
        checks: async () => {
          const backend = d.backend()
          return Promise.all([
            // Backend-specific checks only run for the backend in use: skipped, not reported as failing, for the inactive one.
            ...(backend === 'proxy' ? [d.checkProxy(d.proxyUrl())] : []),
            ...(backend === 'claude-cli' ? [d.checkClaudeCli(d.claudePath())] : []),
            d.checkWorkspaceRoot(d.workspaceRoot()),
            d.checkDataDir(),
            ...d.checkMemory(await a().getMemoryStatus(sessionId)),
            // Informational only (always ok): one command to confirm the active backend and flags.
            { label: `llmBackend: ${backend}`, ok: true },
            { label: `enableShell: ${d.enableShell() ?? false}, enableWeb: ${d.enableWeb() ?? false}`, ok: true },
            // Provider API keys are stored plaintext in the settings file, not an OS keychain.
            { label: 'provider keys stored: plaintext in config.json (no OS keychain integration)', ok: true },
          ])
        },
        format: d.format,
      }),
    )
  }

  async function config(args: string[]): Promise<void> {
    for (const block of await runConfigCommand(args, ports.config)) say(block)
  }

  async function layers(args: string[]): Promise<void> {
    for (const block of await runLayersCommand(args, ports.layers)) say(block)
  }

  async function model(args: string[]): Promise<void> {
    const command = parseModelCommand(args, ports.model.current(), ports.model.defaultNote)
    if (command.kind === 'show') say(`\n${command.message}\n`)
    else await config(command.configArgs)
  }

  async function project(args: string[]): Promise<void> {
    const command = ports.project.parse(args, a().getActiveProject())
    if (command.kind === 'show') say(`\n${command.message}\n`)
    else if (command.kind === 'clear') await config(['reset', 'activeProject'])
    else await config(['set', 'activeProject', command.project])
  }

  async function clear(): Promise<void> {
    const result = (await a().clearSession(sessionId)) as { inProgress?: boolean } | undefined
    if (result?.inProgress) return say('\nA request in this chat is being carried out right now, so it was not cleared. Try again when it has finished.\n')
    resetForNewSession(session)
    ports.clearApprovalMemory()
    say('\n✓ Started a fresh conversation.\n')
  }

  const explained = (lines: () => string[]) => () => say(explainBlock(lines()))

  return {
    '/why': explained(ports.explain.why),
    // Bare /layers is the last-turn fired/skipped view; its subcommands (settings/on/off/reset) edit the on/off choices.
    '/layers': (args) => (args.length === 0 ? explained(ports.explain.layers)() : layers(args)),
    '/sources': explained(ports.explain.sources),
    '/steps': explained(ports.explain.steps),
    '/plan': plan,
    '/help': () => say(`\n${ports.helpText()}\n`),
    '/clear': clear,
    '/new': clear,
    '/status': async () =>
      say(
        await runStatusCommand(session, {
          transcriptLength: async () => (await a().getTranscript(sessionId)).length,
          undoLogEntries: () => a().listUndoLogEntries(),
          spendCapLine,
          format: ports.status.format,
        }),
      ),
    '/export': exportTranscript,
    '/undo': async () => say(await runUndoCommand(session, { transcript: () => a().getTranscript(sessionId), plan: ports.undo.plan, undoLast: () => a().undoLastTurn(sessionId) })),
    '/undo-action': undoAction,
    '/memory': memory,
    '/search': async (args) => say(await runSearchCommand(args, { search: (query) => a().searchTranscript(query), format: ports.search.format })),
    '/goals': async () => say(await runGoalsCommand({ state: () => a().getGoalGraphState(sessionId), format: ports.goals.format })),
    '/model': model,
    '/project': project,
    '/email': async (args) => say(await ports.email(args)),
    '/cost': async () =>
      say(await runCostCommand(session, { spendCapLine, spendState: () => a().getSpendState(sessionId), format: ports.cost.format })),
    '/doctor': doctor,
    '/config': config,
    '/checkpoint': async (args) =>
      say(await runCheckpointCommand(args, { clear: () => a().clearCheckpoint(sessionId), status: () => a().getCheckpointStatus(sessionId) })),
  }
}
