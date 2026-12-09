// The executors of the tools a model calls in a workspace assistant: read_file, list_directory, write_file (a write is only staged), run
// a command (only staged) and send an email (only staged). Each checks its own concrete arguments before anything is staged, whatever
// the text of the person's message said. The part does not stage: the app passes `stage`. No Node import. Shared part (parts.chat_action_tools).
import type { FsBackend } from '../memory/fs-backend'
import { optionalStringArg, requireNonEmptyStringArg, requireStringArg } from '../tool-args'
import type { StagedActionPayload } from './chat-staged-actions'
import { assertRealPathInWorkspace, resolveInWorkspace } from './workspace-path'

export interface WorkspaceToolsContext {
  backend: FsBackend
  workspaceRoot: string
}

export type StageAction = (backend: FsBackend, workspaceRoot: string, payload: StagedActionPayload) => Promise<{ id: string }>

/** A read that worked and found nothing: an answer ("no such file"), not a tool fault. Typed so a control plane can tell a probe from a broken tool without matching message text. */
export class ToolNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolNotFoundError'
  }
}

export type FileToolResult = { kind: 'text'; text: string } | { kind: 'staged_write'; id: string; path: string; content: string }

/** A path as the workspace root names it, checked (lexically and through links); the resolved path. */
export async function resolveAndVerify(ctx: WorkspaceToolsContext, requestedPath: string): Promise<string> {
  const resolved = resolveInWorkspace(ctx.workspaceRoot, requestedPath)
  await assertRealPathInWorkspace(ctx.backend, ctx.workspaceRoot, resolved)
  return resolved
}

/** A file's content now, for a diff against a proposed write; undefined when it does not exist yet. */
export async function readCurrentFileContent(backend: FsBackend, workspaceRoot: string, requestedPath: string): Promise<string | undefined> {
  return backend.readTextFile(await resolveAndVerify({ backend, workspaceRoot }, requestedPath))
}

/** Executes one of the three file tools by name. Real I/O for read and list; write only stages. */
export async function executeFileTool(ctx: WorkspaceToolsContext, stage: StageAction, toolName: string, input: Record<string, unknown>): Promise<FileToolResult> {
  switch (toolName) {
    case 'read_file': {
      const resolved = await resolveAndVerify(ctx, requireStringArg(input, 'path'))
      const content = await ctx.backend.readTextFile(resolved)
      if (content === undefined) throw new ToolNotFoundError(`File not found: ${input.path as string}`)
      return { kind: 'text', text: content }
    }
    case 'list_directory': {
      const resolved = await resolveAndVerify(ctx, requireStringArg(input, 'path'))
      return { kind: 'text', text: (await ctx.backend.readDir(resolved)).join('\n') }
    }
    case 'write_file': {
      const path = requireStringArg(input, 'path')
      let content = requireStringArg(input, 'content')
      // Validated now: a proposal for an out-of-scope path fails at once rather than getting staged.
      const resolved = await resolveAndVerify(ctx, path)
      // Keep the end-of-file newline: model output routinely drops the last "\n", which would silently change the file's last line.
      const existing = await ctx.backend.readTextFile(resolved)
      if (existing !== undefined && existing.endsWith('\n') && content !== '' && !content.endsWith('\n')) content += '\n'
      const { id } = await stage(ctx.backend, ctx.workspaceRoot, { kind: 'write', path, content })
      return { kind: 'staged_write', id, path, content }
    }
    default:
      throw new Error(`Unknown file tool: ${toolName}`)
  }
}

export type ShellToolResult = { kind: 'staged_shell'; id: string; command: string; cwd: string }

/** run_shell_command: the cwd is resolved and checked now; the command is staged, never run. */
export async function executeShellTool(ctx: WorkspaceToolsContext, stage: StageAction, toolName: string, input: Record<string, unknown>): Promise<ShellToolResult> {
  if (toolName !== 'run_shell_command') throw new Error(`Unknown shell tool: ${toolName}`)
  const command = requireStringArg(input, 'command')
  const requestedCwd = typeof input.cwd === 'string' ? input.cwd : '.'
  const resolvedCwd = await resolveAndVerify(ctx, requestedCwd)
  const { id } = await stage(ctx.backend, ctx.workspaceRoot, { kind: 'shell', command, cwd: resolvedCwd })
  return { kind: 'staged_shell', id, command, cwd: resolvedCwd }
}

export type EmailToolResult = { kind: 'staged_email'; id: string; to: string; subject: string; body: string; cc?: string; bcc?: string }

export interface EmailToolPorts {
  /** The error an argument problem raises (the app's own class). */
  invalid: (message: string) => Error
  /** Whether a text looks like an address. */
  isAddress: (value: string) => boolean
  /** The outgoing-text check; a problem has the message to raise. */
  outgoingProblem: (subject: string, body: string) => { message: string } | undefined
}

/** send_email: the arguments are checked now; the email is staged, never sent. */
export async function executeEmailTool(ctx: WorkspaceToolsContext, stage: StageAction, ports: EmailToolPorts, toolName: string, input: Record<string, unknown>): Promise<EmailToolResult> {
  if (toolName !== 'send_email') throw new Error(`Unknown action tool: ${toolName}`)
  const to = requireNonEmptyStringArg(input, 'to', ports.invalid)
  const subject = requireNonEmptyStringArg(input, 'subject', ports.invalid)
  const body = requireNonEmptyStringArg(input, 'body', ports.invalid)
  const cc = optionalStringArg(input, 'cc', ports.invalid)
  const bcc = optionalStringArg(input, 'bcc', ports.invalid)
  for (const [label, value] of [['to', to], ['cc', cc], ['bcc', bcc]] as const) {
    if (value !== undefined && !ports.isAddress(value)) throw ports.invalid(`"${label}" is not a valid email address: ${value}`)
  }
  const problem = ports.outgoingProblem(subject, body)
  if (problem) throw ports.invalid(problem.message)
  const { id } = await stage(ctx.backend, ctx.workspaceRoot, { kind: 'email', to, subject, body, cc, bcc })
  return { kind: 'staged_email', id, to, subject, body, cc, bcc }
}
