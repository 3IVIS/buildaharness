// What an app keeps while it resolves staged actions by id after a yes in the conversation: a guard against two overlapping approvals of one
// id, the record of what was carried out (for the reply check, which must not take a claim for an action that has no record), the start of a
// chained request, the output of recent commands, the sessions where the network containment refused a command, and the wording of the
// decline, the chain summary, the chained next prompt and the containment note. No I/O and no model call. Shared part (parts.approval_resolution).

import { shellApprovalReason } from './tool-staging'
import { partialDeliveryReport, type PartialDelivery } from './partial-delivery'

/** One short clause for an applied action. */
export interface AppliedActionFields {
  kind: string
  path?: string
  command?: string
  to?: string
  subject?: string
  tool?: string
  server?: string
  text?: string
  partial?: PartialDelivery
  execution?: { exitCode?: number | null }
}

/** `wrote <path>`, ``ran `<command>` (exit code <n>)`` or `sent an email to <to> ("<subject>")`; undefined for any other kind (an undo, a batch). */
export function describeAppliedAction(applied: AppliedActionFields): string | undefined {
  if (applied.kind === 'write') return `wrote ${applied.path}`
  if (applied.kind === 'shell') return `ran \`${applied.command}\` (exit code ${applied.execution?.exitCode ?? 'n/a'})`
  if (applied.kind === 'email') {
    return applied.partial
      ? `sent an email to ${applied.partial.sentTo.join(', ')} only ("${applied.subject}"); NOT sent to ${applied.partial.notSentTo.join(', ')}`
      : `sent an email to ${applied.to} ("${applied.subject}")`
  }
  if (applied.kind === 'external') return `called the tool "${applied.tool}" on ${applied.server}`
  if (applied.kind === 'reminder') return `created a reminder "${applied.text}"`
  return undefined
}

/** `250 ms` below a second, else `1.5 s`. */
export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

/**
 * The note added to a command's output when the command looks like a network request and no host is allowed: a model reading the output
 * would otherwise blame the destination for what a local restriction did, and go looking for a way around it.
 */
export function networkContainmentNote(): string {
  return (
    '\n\n[network-containment note: outbound network access from this command is denied by default ' +
    '(no hosts on the configured allowlist) — any HTTP response code or connection failure shown above for ' +
    'an external host came from this local restriction, not from the destination itself. If the task needs live information ' +
    'from the network, tell the user you could not look it up; do not answer from memory as if it had been verified, and do not cite this command as the source of any fact. ' +
    'If the task needs something downloaded or installed, tell the user it could not be fetched; do not look for a copy elsewhere on this machine ' +
    '(other projects, result or build folders, system directories) and do not install anything system-wide (sudo, --break-system-packages) to get around the restriction.]'
  )
}

/** The reply to a declined action. A chained action, or one after an earlier action of the request already ran, must not claim nothing was run. */
export function declineReply(afterEarlierAction: boolean): string {
  return afterEarlierAction ? 'Cancelled — that additional action was not run.' : 'Cancelled — nothing was written or run.'
}

/** The reply to the last approved action of a chain, with what the whole request changed (from the system's own record); unchanged when only one action ran. */
export function chainSummaryReply(reply: string, chain: readonly string[]): string {
  return chain.length > 1 ? `${reply}\n\nEverything you approved for this request is done. What changed:\n${chain.map((a) => `- ${a}`).join('\n')}` : reply
}

/** The tool call as the debug log writes it, and the result cut to `max` characters with the full length said. */
export function loggedToolResult(result: string, max = 4000): string {
  return `${result.slice(0, max)}${result.length > max ? `\n… (truncated, ${result.length} chars total)` : ''}`
}

/** The next staged action of a chain, as the part reads it. */
export type ChainedAction =
  | { kind: 'write'; path: string }
  | { kind: 'shell'; command: string; cwd: string }
  | { kind: 'email'; to: string; subject: string; body: string; cc?: string; bcc?: string }
  | { kind: string }

/** The prompt for the next action of a chain, led by what the previous one did; undefined for a kind that is never chained. The app supplies how a write's diff and an email body are shown. */
export function chainedApprovalReason(previousOutcome: string, next: ChainedAction, show: { writeDiff(path: string): string; emailBody(body: string): string; mayLeaveWorkspace?(command: string): boolean }): string | undefined {
  if (next.kind === 'write') return `${previousOutcome}\n\nNext, it also proposes writing to "${(next as { path: string }).path}":\n${show.writeDiff((next as { path: string }).path)}`
  if (next.kind === 'shell') {
    const { command, cwd } = next as { command: string; cwd: string }
    // The same text, and the same warning, as a command proposed on its own.
    const proposal = shellApprovalReason(command, cwd, show.mayLeaveWorkspace?.(command) ?? false).slice('Proposes running: '.length)
    return `${previousOutcome}\n\nNext, it also proposes running: ${proposal}`
  }
  if (next.kind === 'email') {
    const e = next as { to: string; subject: string; body: string; cc?: string; bcc?: string }
    const recipients = [`  To: ${e.to}`, ...(e.cc ? [`  Cc: ${e.cc}`] : []), ...(e.bcc ? [`  Bcc: ${e.bcc}`] : [])].join('\n')
    return `${previousOutcome}\n\nNext, it also proposes sending an email:\n${recipients}\n  Subject: ${e.subject}\n\n${show.emailBody(e.body)}`
  }
  return undefined
}

export interface ApprovalLedgerOptions {
  /** How many recent command outputs are kept. Default 6. */
  recentCommands?: number
  /** A command output longer than this is kept as its first and last half of `keep`. Default 8000. */
  outputCap?: number
  /** Characters kept from each end of a long output. Default 4000. */
  keep?: number
}

export interface ApprovalLedger {
  /** Every action carried out through an approval, in order. */
  readonly appliedActions: string[]
  /** Parallel to `appliedActions`: the clause plus, for a write, its short diff. */
  readonly appliedActionDetails: string[]
  /** The command and the start and end of the output of each recent command. */
  readonly recentCommandOutputs: { command: string; output: string }[]
  networkDenied(sessionId: string): boolean
  markNetworkDenied(sessionId: string): void
  /** The first action of a request starts a chain: remembers where in `appliedActions` this session's request begins. A chained action (not the first) leaves it. */
  beginRequest(sessionId: string, chained: boolean): void
  /** The clauses of the request now being approved. */
  chain(sessionId: string): string[]
  /** Records an applied action's clause and detail (the detail defaults to the clause). */
  record(clause: string, detail?: string): void
  recordCommandOutput(command: string, output: string): void
  /** Runs `work` unless `id` is already being resolved, in which case it throws; the id is released afterwards however `work` ends. */
  exclusive<T>(id: string, work: () => Promise<T>): Promise<T>
}

/** The per-service state of the resolution of staged actions. */
export function createApprovalLedger(options: ApprovalLedgerOptions = {}): ApprovalLedger {
  const recentCommands = options.recentCommands ?? 6
  const outputCap = options.outputCap ?? 8000
  const keep = options.keep ?? 4000
  const appliedActions: string[] = []
  const appliedActionDetails: string[] = []
  const recentCommandOutputs: { command: string; output: string }[] = []
  const networkDenied = new Set<string>()
  const chainStart = new Map<string, number>()
  const inFlight = new Set<string>()
  return {
    appliedActions,
    appliedActionDetails,
    recentCommandOutputs,
    networkDenied: (sessionId) => networkDenied.has(sessionId),
    markNetworkDenied: (sessionId) => void networkDenied.add(sessionId),
    beginRequest(sessionId, chained) {
      if (!chained) chainStart.set(sessionId, appliedActions.length)
    },
    chain: (sessionId) => appliedActions.slice(chainStart.get(sessionId) ?? appliedActions.length - 1),
    record(clause, detail) {
      appliedActions.push(clause)
      appliedActionDetails.push(detail ?? clause)
    },
    recordCommandOutput(command, output) {
      recentCommandOutputs.push({ command, output: output.length > outputCap ? `${output.slice(0, keep)}\n[… middle of the output not shown …]\n${output.slice(-keep)}` : output })
      if (recentCommandOutputs.length > recentCommands) recentCommandOutputs.shift()
    },
    async exclusive(id, work) {
      // A staged action is removed only after it has been applied, so two overlapping approvals of one id (a double click, a retried request)
      // would both load the record and both apply it: a command run or an email sent twice.
      if (inFlight.has(id)) throw new Error(`Pending action "${id}" is already being resolved`)
      inFlight.add(id)
      try {
        return await work()
      } finally {
        inFlight.delete(id)
      }
    },
  }
}

/** What a declined batch confirmation says: what was found before stopping, and what was not attempted. */
export function batchDeclineReply(probed: readonly { item: string; content: string }[], remaining: readonly string[]): string {
  const findings = probed.map((r) => `### ${r.item}\n${r.content}`).join('\n\n')
  const notAttempted = remaining.map((i) => `- ${i}`).join('\n')
  return `Here's what I found before stopping, as requested:\n\n${findings}\n\nNot attempted:\n${notAttempted}`
}

/** An applied write, revert or email as the part reads it (a command has its own wording: `shellStatusLine`). */
export type AppliedForReply =
  | { kind: 'write'; path: string; content: string }
  | { kind: 'revert'; revertedEntryId: string; restore: readonly { path: string }[]; remove: readonly string[] }
  | { kind: 'email'; to: string; subject: string; partial?: PartialDelivery }
  | { kind: 'reminder'; text: string }

/** The reply to a write, an undo or an email that was carried out: what was done, never a diff (the reader saw it before approving). */
export function appliedActionReply(applied: AppliedForReply): string {
  if (applied.kind === 'write') {
    const lineCount = applied.content === '' ? 0 : applied.content.replace(/\n$/, '').split('\n').length
    const byteCount = new TextEncoder().encode(applied.content).length
    return `Wrote "${applied.path}" (${lineCount} line${lineCount === 1 ? '' : 's'}, ${byteCount} byte${byteCount === 1 ? '' : 's'}).`
  }
  if (applied.kind === 'revert') {
    const parts: string[] = []
    if (applied.restore.length > 0) parts.push(`restored ${applied.restore.map((r) => `"${r.path}"`).join(', ')}`)
    if (applied.remove.length > 0) parts.push(`removed ${applied.remove.map((p) => `"${p}"`).join(', ')}`)
    return `Reverted "${applied.revertedEntryId}" — ${parts.join(' and ')}.`
  }
  if (applied.kind === 'reminder') return `Set the reminder "${applied.text}".`
  return applied.partial ? partialDeliveryReport(applied.subject, applied.partial) : `Sent the email to ${applied.to} — subject "${applied.subject}".`
}

/** The first line of a command's result: what ran, how it ended and how long it took. */
export function shellStatusLine(applied: { command: string; execution: { exitCode?: number | null; timedOut?: boolean } }, durationMs?: number): string {
  return `Ran \`${applied.command}\` (exit code ${applied.execution.exitCode ?? 'n/a'}${applied.execution.timedOut ? ', timed out' : ''}${durationMs !== undefined ? `, ${formatDuration(durationMs)}` : ''}):`
}

/** The tool call as the debug log names it, for any applied action. */
export function appliedToolCallLabel(applied: { kind: string; path?: string; revertedEntryId?: string; to?: string; subject?: string; command?: string; cwd?: string; tool?: string; server?: string; text?: string }): string {
  if (applied.kind === 'external') return `${applied.tool}({"server":"${applied.server}"})`
  if (applied.kind === 'reminder') return `create_reminder({"text":${JSON.stringify(applied.text)}})`
  return applied.kind === 'write' ? `write_file({"path":"${applied.path}"})`
    : applied.kind === 'revert' ? `undo_action({"id":"${applied.revertedEntryId}"})`
    : applied.kind === 'email' ? `send_email({"to":"${applied.to}","subject":"${applied.subject}"})`
    : `run_shell_command({"command":"${applied.command}","cwd":"${applied.cwd}"})`
}

/** Adds one call's token usage to the running total (the cost stays absent until some call reports one). */
export function addTokenUsage(total: { inputTokens: number; outputTokens: number; costUsd?: number } | undefined, u: { inputTokens: number; outputTokens: number; costUsd?: number }): { inputTokens: number; outputTokens: number; costUsd?: number } {
  return {
    inputTokens: (total?.inputTokens ?? 0) + u.inputTokens,
    outputTokens: (total?.outputTokens ?? 0) + u.outputTokens,
    costUsd: u.costUsd !== undefined ? (total?.costUsd ?? 0) + u.costUsd : total?.costUsd,
  }
}

/** Whether an earlier assistant message of a paused tool loop proposed one of the named tools (so a decline cannot claim nothing was run). */
export function proposedAnyOf(messages: readonly { role: string; toolCalls?: readonly { name: string }[] }[] | undefined, names: ReadonlySet<string>): boolean {
  return messages?.some((m) => m.role === 'assistant' && m.toolCalls?.some((c) => names.has(c.name))) === true
}
