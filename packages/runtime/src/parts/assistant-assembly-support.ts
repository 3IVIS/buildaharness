// Two decisions the assistant's constructor and its memory commands need that carry no model call: whether a session knows a file it is about to
// replace (it read the file or wrote it itself), and what the outcome of a memory consolidation run is called. Shared part
// (parts.assistant_assembly_support); the stores, the wording of the sources and the path rules are the app's, reached through arguments.

/**
 * Whether the session has read or written the file at `relative`: a write over an existing file is refused unless it has, so a model cannot replace a
 * file with contents it guessed. `sourcesRead` entries look like `read_file: <path>`, `appliedActions` like `wrote <path>`; `relativeOf` makes a
 * path workspace-relative.
 */
export function sessionKnowsFile(input: { sourcesRead: readonly string[]; appliedActions: readonly string[]; relative: string; relativeOf: (path: string) => string; readPrefix?: string; wrotePrefix?: string }): boolean {
  const readPrefix = input.readPrefix ?? 'read_file: '
  const wrotePrefix = input.wrotePrefix ?? 'wrote '
  const matches = (entry: string, prefix: string): boolean => entry.startsWith(prefix) && input.relativeOf(entry.slice(prefix.length)) === input.relative
  return input.sourcesRead.some((entry) => matches(entry, readPrefix)) || input.appliedActions.some((action) => matches(action, wrotePrefix))
}

export type ConsolidationRunStatus = 'disabled' | 'needs_audit_log' | 'failed' | string

export interface ConsolidationWording {
  disabled: string
  needsAuditLog: string
  failed: string
  none: string
  /** The sentence for `staged` proposals (1 or more). */
  staged(count: number): string
}

/** The outcome of a consolidation run: a run that did not happen says why and nothing changed, a run that staged nothing says so, else how many wait for the user. */
export function consolidationOutcome(status: ConsolidationRunStatus, stagedCount: () => Promise<number>, wording: ConsolidationWording): Promise<{ status: 'done' | 'nothing_to_do'; message: string }> {
  const nothing = (message: string) => Promise.resolve({ status: 'nothing_to_do' as const, message })
  if (status === 'disabled') return nothing(wording.disabled)
  if (status === 'needs_audit_log') return nothing(wording.needsAuditLog)
  if (status === 'failed') return nothing(wording.failed)
  return stagedCount().then((n) => (n === 0 ? { status: 'nothing_to_do' as const, message: wording.none } : { status: 'done' as const, message: wording.staged(n) }))
}
