/**
 * The calls of a model reply that must be staged for approval instead of running: one table of staging tools, in the order they are
 * looked for (the first one found wins; the rest of the reply is not run), and the adoption of a call a backend already staged.
 * What a tool is, how it stages and how its reason reads are the app's, passed in as ports.
 */
import type { ToolCallResult } from '../llm-client'
import type { PausedResult, StageOutcome } from './tool-loop'

export interface StagedProposal {
  id: string
  /** The kind of pending action: the app's own word ('write', 'shell', 'email'). */
  kind: string
  /** What the person is asked to approve. */
  reason: string
}

export interface StagingTool {
  name: string
  /** Thrown when a reply proposes this tool but the app has not configured it: the name of the missing configuration (`fileTools`). Left undefined when the tool is always available. */
  configured: boolean
  missingConfig: string
  /**
   * Refuses before anything is staged: the message the model sees, or undefined to go on. Runs after the step is reported and
   * before `execute`.
   */
  preflight?(input: Record<string, unknown>): Promise<string | undefined>
  /** Stages the proposal. A throw here is a rejection the model sees and can correct, not an error of the turn. */
  execute(input: Record<string, unknown>): Promise<unknown>
  /** Reads the staged result into id, kind and reason. A throw here is an error of the turn. */
  describe(staged: unknown): Promise<StagedProposal>
}

export interface StageCallsPorts<P extends PausedResult> {
  /** Staging tools in lookup order. */
  tools: readonly StagingTool[]
  /** A call a backend staged itself (it carries the id): returns the paused result, or undefined when the reply holds none. */
  adoptStaged?(call: ToolCallResult): Promise<P | undefined>
  /** The name of the adoption call. */
  adoptedCallName?: string
  /** Builds the paused result of a tool the loop staged itself, keeping the call so the loop can resume. */
  paused(proposal: StagedProposal, resume: { toolCall: ToolCallResult; assistantContent: string }): P
  reportStep(tool: string, input: Record<string, unknown>): void
}

export async function stageProposedCalls<P extends PausedResult>(
  response: { content: string; toolCalls: ToolCallResult[] },
  ports: StageCallsPorts<P>,
): Promise<StageOutcome<P> | undefined> {
  if (ports.adoptStaged && ports.adoptedCallName) {
    const adopted = response.toolCalls.find((call) => call.name === ports.adoptedCallName)
    if (adopted) {
      const result = await ports.adoptStaged(adopted)
      if (result) return { kind: 'paused', result }
    }
  }
  for (const tool of ports.tools) {
    const call = response.toolCalls.find((c) => c.name === tool.name)
    if (!call) continue
    if (!tool.configured) throw new Error(`${tool.name} tool call received but ${tool.missingConfig} is not configured`)
    ports.reportStep(tool.name, call.input)
    if (tool.preflight) {
      const refusal = await tool.preflight(call.input)
      if (refusal) return { kind: 'rejected', call, error: new Error(refusal) }
    }
    let staged: unknown
    try {
      staged = await tool.execute(call.input)
    } catch (error) {
      return { kind: 'rejected', call, error }
    }
    const proposal = await tool.describe(staged)
    return { kind: 'paused', result: ports.paused(proposal, { toolCall: call, assistantContent: response.content }) }
  }
  return undefined
}

/** The approval prompt for a proposed shell command; a command that names a path outside its working directory carries the extra warning (approval is its only gate then). */
export function shellApprovalReason(command: string, cwd: string, mayLeaveWorkspace: boolean): string {
  const base = `Proposes running: ${command}\n  (cwd: ${cwd})`
  if (!mayLeaveWorkspace) return base
  return (
    `${base}\n  [Warning: this command references a path outside its working directory — unlike file writes, ` +
    'shell commands are not filesystem-sandboxed once approved; approval is the only gate.]'
  )
}

/**
 * A write's content with the file's end-of-file newline kept: model output routinely drops the last "\n", which would silently change
 * the file's last line. Empty content stays empty.
 */
export function keepFinalNewline(existing: string | undefined, content: string): string {
  return existing !== undefined && existing.endsWith('\n') && content !== '' && !content.endsWith('\n') ? `${content}\n` : content
}

/**
 * The tool error for a write over an existing file that this conversation has not read, or undefined when the write may go ahead (a
 * new file, or one read or written already). A write is a full replacement, so it has to be based on what the file really holds.
 */
export async function unreadWriteRefusal(input: Record<string, unknown>, ports: {
  /** Whether the file exists; may throw for a path the executor rejects with its own message (then there is no refusal here). */
  exists(path: string): Promise<boolean>
  /** The path as the reads are recorded (relative to the workspace). */
  relative(path: string): string
  /** Whether a read of this file happened earlier this turn. */
  readThisTurn(relativePath: string): boolean
  /** Whether the session has read or written it before. */
  knownToSession(relativePath: string): boolean
}): Promise<string | undefined> {
  if (typeof input.path !== 'string') return undefined
  try {
    if (!(await ports.exists(input.path))) return undefined
  } catch {
    return undefined
  }
  const relative = ports.relative(input.path)
  if (ports.readThisTurn(relative) || ports.knownToSession(relative)) return undefined
  return `"${input.path}" already exists and has not been read in this conversation, so a write would replace it with contents you have not seen. Read it with read_file first, then write the full updated content.`
}

/** One reason per kind of pending action, read from the staged payload; one table serves a call the loop staged and a call a backend staged. */
export type StagedReasons = Record<string, (payload: Record<string, unknown>) => string | Promise<string>>

/**
 * A call a backend already staged (`{ id, kind, ...payload }`) read into the paused result. A kind the table does not know is the
 * fallback kind (the one the backends stage without naming it).
 */
export async function adoptStagedCall(call: ToolCallResult, reasons: StagedReasons, fallbackKind: string): Promise<PausedResult & { pendingActionKind: string }> {
  const { id, kind, ...payload } = call.input as { id: string; kind: string } & Record<string, unknown>
  const resolved = Object.prototype.hasOwnProperty.call(reasons, kind) ? kind : fallbackKind
  return { kind: 'needs_approval', reason: await reasons[resolved](payload), pendingActionId: id, pendingActionKind: resolved }
}

/** The proposal of a staged result of one kind (its id and the fields the reason reads). */
export async function describeStagedResult(kind: string, staged: { id: string } & Record<string, unknown>, reasons: StagedReasons): Promise<StagedProposal> {
  return { id: staged.id, kind, reason: await reasons[kind](staged) }
}
