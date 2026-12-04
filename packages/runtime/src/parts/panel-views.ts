// The view models of the small full-screen panels (what it remembers, goals, search hits, the plan graph): the rows and their wording as plain data.
// The panel draws the rows and wires the buttons; the labels, the "which button shows" rules and the section headings are decided here, without a screen.
// Structurally typed: the panel's own record types satisfy these shapes.

import { clipAtWord, stripMarkdown } from './view-text'
import { searchQueryToRun } from './search-state'

// ---- memory

export interface WriteModeOption<M extends string> { value: M; label: string }

/** What may be saved across turns, as the select offers it. */
export const MEMORY_MODE_OPTIONS: readonly WriteModeOption<'staged' | 'auto' | 'user_only'>[] = [
  { value: 'staged', label: 'Staged: ask me before saving what is learned across turns' },
  { value: 'auto', label: 'Auto: save cross-turn learning directly' },
  { value: 'user_only', label: 'User only: never save anything I did not state myself without asking' },
]

/** The button that switches saving off or on again. */
export const memorySavingLabel = (off: boolean): string => (off ? 'Resume saving memory' : 'Stop saving memory')

/** The "Tidy memory" button shows unless the consolidation writer is known to be off. */
export const showTidyButton = (writers: { consolidation: boolean } | undefined): boolean => writers?.consolidation ?? true

export interface PendingFactRow { text: string; flags: string[] }

/** A fact waiting for confirmation: its text and the notes that go after it. */
export function pendingFactRow(f: { text: string; flagged?: boolean; previouslyRejected?: boolean }): PendingFactRow {
  const flags: string[] = []
  if (f.flagged) flags.push('(flagged: reads like an instruction, review before confirming)')
  if (f.previouslyRejected) flags.push('(previously rejected, restated)')
  return { text: f.text, flags }
}

/** The line of a staged tidy-up proposal. */
export const proposalLine = (p: { kind: string; touchesUserAsserted?: boolean; text?: string; reason: string }): string =>
  `[${p.kind}]${p.touchesUserAsserted ? ' (touches something you said yourself)' : ''} ${p.text ? `-> "${p.text}" ` : ''}${p.reason}`

export interface HistoryRow { seq: number; text: string; canUndo: boolean }

/** The audit log, newest first, with whether each change can be undone (an undo and an erased fact cannot). */
export function historyRows(history: readonly { seq: number; op: string; store: string; erased?: boolean; factId: string; before?: { text: string }; after?: { text: string } }[]): HistoryRow[] {
  return [...history].reverse().map((e) => ({
    seq: e.seq,
    text: `#${e.seq} ${e.op} [${e.store}] ${e.erased ? '(erased by you)' : (e.after ?? e.before)?.text ?? e.factId}`,
    canUndo: e.op !== 'undo' && !e.erased,
  }))
}

/** Whether the archived fact at this index can be restored (only the head of the list was set aside by staged forgetting). */
export const canRestoreArchived = (index: number, restorableCount: number, hasRestore: boolean): boolean => index < restorableCount && hasRestore

/** A session digest's line. */
export const digestLine = (d: { createdAt: string; oneLine: string }): string => `${d.createdAt.slice(0, 10)} ${d.oneLine}`

// ---- goals

export type GoalVisibility = 'suggested_not_committed' | 'done' | 'freshly_computed' | 'carried_over'

/** Empty label = not shown: 'done' repeats the DONE status badge and 'freshly_computed' is the unremarkable default. */
const VISIBILITY_LABEL: Record<GoalVisibility, string> = {
  suggested_not_committed: 'Suggested, not committed',
  done: '',
  freshly_computed: '',
  carried_over: 'Carried over',
}

export const goalVisibilityLabel = (v: GoalVisibility): string => VISIBILITY_LABEL[v]

/** The words about a thread's tasks: none yet, or how many are complete, failed and pending. */
export function taskSummaryText(t: { total: number; complete: number; failed: number; pending: number }): string {
  if (t.total === 0) return 'No tasks yet'
  return `${t.complete}/${t.total} complete${t.failed > 0 ? `, ${t.failed} failed` : ''}${t.pending > 0 ? `, ${t.pending} pending` : ''}`
}

/** One status badge: ACTIVE for the active thread, else its own status, so the same word never shows twice. */
export const threadBadge = (t: { isActive: boolean; status: string }): { text: string; active: boolean } => (t.isActive ? { text: 'ACTIVE', active: true } : { text: t.status, active: false })

/** The relation to the sibling threads, with the plural when there are several. */
export const siblingsLabel = (relation: string | undefined, siblingIds: readonly unknown[] | undefined): string | null => (relation ? `${relation} sibling${siblingIds && siblingIds.length > 1 ? 's' : ''}` : null)

export type GoalsPanelState = 'loading' | 'empty' | 'threads'

/** What the goals panel shows: still loading (null), no threads, or the list. */
export const goalsPanelState = (state: { threads: readonly unknown[] } | null): GoalsPanelState => (state === null ? 'loading' : state.threads.length === 0 ? 'empty' : 'threads')

// ---- search

/** A transcript role by name: the assistant is shown by its product name, the stored role value stays what it is. */
export const roleLabel = (role: string, assistantName = 'Aielia'): string => (role === 'assistant' ? assistantName : role === 'user' ? 'You' : role)

/** The plain-text accessible name of a hit (the highlighting inside is decorative only). */
export const hitAriaLabel = (role: string, when: string, content: string, assistantName = 'Aielia'): string => `${roleLabel(role, assistantName)} message, ${when}: ${content}`

/** The empty-results line. */
export const noResultsText = (query: string): string => `No results for "${query.trim()}".`

// ---- plan graph panel

/** The words and the time written into an exported plan page: the goal's description and a UTC minute stamp. */
export function planExportMeta<T>(snapshot: { nodes: Record<string, { node_type: string; metadata: { description?: string } }>; tokens: T }, now: Date): { goal: string; timestamp: string; tokens: T } {
  const goal = Object.values(snapshot.nodes).find((n) => n.node_type === 'goal')
  return { goal: goal?.metadata.description ?? '', timestamp: now.toISOString().slice(0, 16).replace('T', ' ') + ' UTC', tokens: snapshot.tokens }
}

/** Whether a message from the viewer page says it is ready for the snapshot (only from its own window). */
export const isViewerReady = (data: unknown, fromViewer: boolean): boolean => fromViewer && (data as { type?: unknown } | null)?.type === 'ready'

/** The line shown when the viewer page could not load. */
export const viewerLoadErrorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// ---- what the panels still decided for themselves

/** The 1-based number a panel button passes (the same number `/memory forget <n>` takes), as text. */
export const listSelector = (index: number): string => String(index + 1)

/** The optional lists of the memory panel's data, with their defaults: nothing restorable, no proposals, no digests. */
export function memoryPanelLists<P, D>(data: { restorableCount?: number; proposals?: P[]; digests?: D[] }): { restorable: number; proposals: P[]; digests: D[] } {
  return { restorable: data.restorableCount ?? 0, proposals: data.proposals ?? [], digests: data.digests ?? [] }
}

export interface SearchHitRow { content: string; when: string; roleText: string; label: string; snippet: string }
/** How one search hit reads: the plain text (markdown stripped), when, who, the accessible name (plain text, the highlighting is decoration) and the clipped snippet. */
export function searchHitView<At>(hit: { role: string; content: string; at: At }, formatWhen: (at: At) => string, assistantName = 'Aielia', snippetChars = 160): SearchHitRow {
  const content = stripMarkdown(hit.content)
  const when = formatWhen(hit.at)
  return { content, when, roleText: roleLabel(hit.role, assistantName), label: hitAriaLabel(hit.role, when, content, assistantName), snippet: clipAtWord(content, snippetChars) }
}

/** A submitted search: a blank query clears the results; otherwise the search runs and its hits (or its failure, which is passed on) are reported. */
export async function runSearchFlow<H>(query: string, search: (query: string) => Promise<H[]>, report: { clear(): void; start(): void; done(hits: H[]): void; failed(): void }): Promise<void> {
  const trimmed = searchQueryToRun(query)
  if (!trimmed) return report.clear()
  report.start()
  try {
    report.done(await search(trimmed))
  } catch (err) {
    report.failed()
    throw err
  }
}

export interface GoalThreadRowView { badge: { text: string; active: boolean }; visibility: string | null; siblings: string | null }
/** The labels of one goal thread row: its single status badge, the visibility label (none when there is nothing to say) and the siblings label. */
export function goalThreadRow(t: { isActive: boolean; status: string; visibility: GoalVisibility; relationToSiblings?: string; siblingIds?: readonly unknown[] }): GoalThreadRowView {
  return { badge: threadBadge(t), visibility: goalVisibilityLabel(t.visibility) || null, siblings: siblingsLabel(t.relationToSiblings, t.siblingIds) }
}
