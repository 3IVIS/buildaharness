// What a chat screen does with a typed slash command and with its first mount, over ports. Four commands are answered on the screen from shared text
// (/why and its siblings, /project, /email, /undo-action) and never sent to the model; each returns whether the message was one. The mount sequence
// loads the saved settings, reads the host's environment, builds the assistant, brings the stored conversation and the plan back. The screen holds the
// state and passes setters and refs as ports; the parsing and wording are the shared command modules', passed in as ports too.
import { splitCommand } from './chat-app-state'

/** A command's answer as an entry in the chat: the command typed, and the lines it gave. */
export type CommandAnswer = (command: string, lines: string[]) => void

export interface CommandPorts<Goal, Undo, Email, Staged> {
  /** The composer is emptied (and shrunk back) once its text has been taken as a command. */
  clearComposer(): void
  answer: CommandAnswer
  // /why, /layers, /sources, /steps, /plan
  isExplainCommand(message: string): boolean
  hasPlanStatus(): boolean
  getGoalGraph(): Promise<Goal | undefined>
  explain(message: string, goalGraph: Goal | undefined): string[] | undefined | null
  // /project
  activeProject(): string | undefined
  parseProject(args: string[], active: string | undefined): { kind: string; message: string; project?: string }
  saveActiveProject(project: string | undefined): void
  // /email
  parseEmail(args: string[]): Email
  formatEmail(parsed: Email): string[]
  // /undo-action
  assistantReady(): boolean
  parseUndo(args: string[]): Undo
  listUndoLog(): Promise<string>
  stageUndo(id: string): Promise<Staged>
  showApproval(staged: { reason: string; pendingActionId: string }): void
}

type UndoParsed = { kind: 'list' } | { kind: string; id: string }
type StagedResult = { status: 'error'; message: string } | { status: string; reason: string; pendingActionId: string }

/** /why, /layers, /sources, /steps and /plan: answered from the last turn on screen, never sent to the model. Returns whether `message` was one. */
export function explanationCommand<G, U, E, S>(message: string, p: CommandPorts<G, U, E, S>): boolean {
  if (!p.isExplainCommand(message.trim())) return false
  p.clearComposer()
  void (async () => {
    // /plan with no drafted plan says whether the request was worked as tracked goal tasks, which needs the goal graph.
    const needsGoals = message.trim() === '/plan' && !p.hasPlanStatus()
    const goalGraph = needsGoals ? await p.getGoalGraph() : undefined
    const lines = p.explain(message, goalGraph)
    if (lines) p.answer(message.trim(), lines)
  })()
  return true
}

/** /project [name | clear]: the answer is shown, then the choice is saved like any Settings change. */
export function projectCommand<G, U, E, S>(message: string, p: CommandPorts<G, U, E, S>): boolean {
  const { command, args } = splitCommand(message)
  if (command !== '/project') return false
  const parsed = p.parseProject(args, p.activeProject())
  p.clearComposer()
  p.answer(message.trim(), [parsed.message])
  if (parsed.kind === 'set') p.saveActiveProject(parsed.project)
  else if (parsed.kind === 'clear') p.saveActiveProject(undefined)
  return true
}

/** /email <subcommand>: shown from the shared parse and wording. */
export function emailCommand<G, U, E, S>(message: string, p: CommandPorts<G, U, E, S>): boolean {
  const { command, args } = splitCommand(message)
  if (command !== '/email') return false
  p.clearComposer()
  p.answer(message.trim(), p.formatEmail(p.parseEmail(args)))
  return true
}

/** /undo-action [id]: lists revertible edits, or stages a revert that goes through the ordinary approval card. */
export function undoActionCommand<G, U, E, S>(message: string, p: CommandPorts<G, U & UndoParsed, E, S & StagedResult>): boolean {
  const { command, args } = splitCommand(message)
  if (command !== '/undo-action') return false
  p.clearComposer()
  const show = (lines: string[]): void => p.answer(message.trim(), lines)
  if (!p.assistantReady()) { show(['Aielia is still starting up — try again in a moment.']); return true }
  void (async () => {
    const parsed = p.parseUndo(args)
    // A plain browser tab has no file tools, so the list is empty and says there is nothing to revert.
    if (parsed.kind === 'list') return show((await p.listUndoLog()).split('\n'))
    const staged = await p.stageUndo((parsed as { id: string }).id)
    if (staged.status === 'error') return show([`✗ ${(staged as { message: string }).message}`])
    p.showApproval(staged as { reason: string; pendingActionId: string })
  })()
  return true
}

/** The commands the screen answers itself, in the order they are tried; the first that takes the message ends it. Returns whether one did. */
export function answerChatCommand<G, U, E, S>(message: string, p: CommandPorts<G, U & UndoParsed, E, S & StagedResult>): boolean {
  return explanationCommand(message, p) || projectCommand(message, p) || emailCommand(message, p) || undoActionCommand(message, p)
}

// ---- the first mount

export interface MountPorts<Store, Persisted, Resolved extends { config: unknown }, Assistant, Stored> {
  createConfigStore(): Promise<Store & { load(): Promise<Persisted> }>
  /** True where a host (the desktop shell) can tell the environment's backend choice. */
  hasHost(): boolean
  readHostEnv(): Promise<void>
  resolve(persisted: Persisted): Resolved
  cancelled(): boolean
  /** Keeps the store, shows the resolved settings, the layer pins, any key-migration notice and whether first-run setup is needed. */
  applyConfig(store: Store, persisted: Persisted, resolved: Resolved): void
  /** The reason the configuration cannot be used (a spending limit), or nothing. */
  configProblem(config: Resolved['config']): string | undefined
  showProblem(text: string): void
  buildAssistant(config: Resolved['config']): Promise<Assistant>
  setAssistant(a: Assistant): void
  getTranscript(a: Assistant): Promise<unknown>
  restoreEntries(transcript: unknown): Stored[]
  showStored(entries: Stored[]): void
  /** After the stored messages are shown (or there were none): what else of the conversation is still open. */
  shownStored?(a: Assistant): Promise<void>
  planGraphEnabled(config: Resolved['config']): boolean
  loadPlanGraph(a: Assistant): Promise<void>
  warn?(message: string, err: unknown): void
}

/** Loads the saved settings, builds the assistant, shows the stored conversation again and picks up a plan an earlier session left. */
export async function mountChatApp<Store, Persisted, Resolved extends { config: unknown }, Assistant, Stored>(p: MountPorts<Store, Persisted, Resolved, Assistant, Stored>): Promise<void> {
  const warn = p.warn ?? ((m: string, e: unknown) => console.warn(m, e))
  const store = await p.createConfigStore()
  const persisted = await store.load()
  if (p.hasHost()) {
    try { await p.readHostEnv() } catch (err) { warn('Could not read ASSISTANT_LLM_BACKEND from the host environment:', err) }
  }
  const resolved = p.resolve(persisted)
  if (p.cancelled()) return
  p.applyConfig(store, persisted, resolved)
  const problem = p.configProblem(resolved.config)
  if (problem) { p.showProblem(problem); return }
  const assistant = await p.buildAssistant(resolved.config)
  if (p.cancelled()) return
  p.setAssistant(assistant)
  // Show the stored conversation again after a reload (text only: approval cards and run details are not stored in the transcript).
  try {
    const stored = p.restoreEntries(await p.getTranscript(assistant))
    if (!p.cancelled() && stored.length > 0) p.showStored(stored)
    if (!p.cancelled()) await p.shownStored?.(assistant)
  } catch (err) {
    warn('Could not restore the earlier conversation:', err)
  }
  // Plan graph: pick up a plan persisted by an earlier session so the header button/drawer reflect it.
  if (p.planGraphEnabled(resolved.config)) await p.loadPlanGraph(assistant)
}
