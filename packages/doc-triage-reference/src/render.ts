// What a person reads. Every name, reason and path may come from a file or a model, so each goes through `show`:
// hidden characters become \u{..} (escapeFileName), and the result is one line free of terminal controls (oneLine).
import { escapeFileName, type AppEvent, type Decision, type JobEvent } from '@buildaharness/runtime'
import { formatJobEvent, indentBlock, oneLine } from '@buildaharness/app-node'
import type { ListResult } from './actions/list.js'
import type { PlanMoveResult } from './actions/plan-move.js'
import type { ReviewResult } from './actions/review.js'
import type { UndoResult } from './actions/undo.js'

export const show = (text: string): string => oneLine(escapeFileName(text))

const LEFT_OUT_SHOWN = 20

function leftOut(skipped: { path: string; reason: string }[], truncated?: string): string[] {
  if (skipped.length === 0 && !truncated) return []
  return [
    ...(skipped.length ? [`Left out (${skipped.length}):`] : []),
    ...skipped.slice(0, LEFT_OUT_SHOWN).map((s) => `  ${show(s.path)}: ${show(s.reason)}`),
    ...(skipped.length > LEFT_OUT_SHOWN ? [`  ... and ${skipped.length - LEFT_OUT_SHOWN} more`] : []),
    ...(truncated ? [`The listing stopped early: ${show(truncated)}`] : []),
  ]
}

const ids = (label: string, list: string[]): string[] => (list.length ? [`${label} (${list.length}): ${list.slice(0, 10).map(show).join(', ')}${list.length > 10 ? ', ...' : ''}`] : [])

export function reviewLines(r: ReviewResult): string[] {
  const ending = {
    complete: '',
    stopped: 'Stopped before every batch was sent. Run review again to carry on.',
    aborted: 'Stopped at once. Run review again to carry on.',
    budget_exhausted: 'Stopped: the budget for model calls was used up.',
    spend_cap: 'Stopped: the spending cap was reached. Raise it with: config set capUsd <dollars>',
  }[r.status]
  return [
    `Judged ${r.written.length}, already judged ${r.alreadyDone.length}.`,
    ...r.written.map((v) => `  ${v.needsAction ? 'needs action' : 'no action'}: ${show(v.documentId)}: ${show(v.reason)}${v.due ? ` (due ${show(v.due)})` : ''}`),
    ...r.notJudged.map((n) => `  not judged: ${show(n.id)}: ${show(n.reason)}`),
    ...ids('No usable answer', r.unanswered),
    ...ids('The call failed', r.failed),
    ...ids('Not asked', r.notAsked),
    ...leftOut(r.skippedPaths, r.truncated),
    ...(ending ? [ending] : []),
  ]
}

export function listLines(r: ListResult): string[] {
  return [
    r.documents.length ? `${r.documents.length} document${r.documents.length === 1 ? '' : 's'}:` : 'No documents found.',
    ...r.documents.map((d) => `  ${show(d.id)} (${d.size} bytes)`),
    ...leftOut(r.skippedPaths, r.truncated),
  ]
}

export function planMoveLines(r: PlanMoveResult): string[] {
  return [
    ...(r.reason ? [r.reason] : []),
    ...r.notPlanned.map((n) => `Not planned: ${show(n.id)}: ${show(n.reason)}`),
    ...(r.waiting ? [`${r.waiting} more are waiting for the next move.`] : []),
  ]
}

export const undoLines = (r: UndoResult): string[] => (r.reason ? [r.reason] : [])

export function formatDecision(d: Decision): string {
  return [
    `Needs approval: ${show(d.summary)}`,
    ...(d.details ? [indentBlock(d.details)] : []),
    ...(d.items ?? []).map((item, i) => `  ${i + 1}) ${show(item.label)}`),
    ...(d.warnings ?? []).map((w) => `  Warning: ${show(w)}`),
    ...(d.reversible ? [] : ['  This cannot be undone.']),
  ].join('\n')
}

/** What the person sees while a job runs: progress, notes, text. The rest (decisions, the end) is handled after. */
export function progressLine(e: AppEvent): string | undefined {
  return e.kind === 'count' || e.kind === 'stage' || e.kind === 'note' ? formatJobEvent(e as JobEvent) : undefined
}

/** The outcome of an approved move or undo. */
export function appliedLines(result: unknown): string[] {
  const r = (result ?? {}) as { declined?: boolean; moved?: string[]; failed?: { id: string; reason: string }[]; restored?: string[]; conflicts?: { id: string; reason: string }[]; refused?: string }
  if (r.declined) return ['Declined; nothing was done.']
  if (Array.isArray(r.moved)) {
    return [`Moved ${r.moved.length} file${r.moved.length === 1 ? '' : 's'}. To put them back: undo.`, ...(r.failed ?? []).map((f) => `  not moved: ${show(f.id)}: ${show(f.reason)}`)]
  }
  if (Array.isArray(r.restored)) {
    return [`Moved back ${r.restored.length} file${r.restored.length === 1 ? '' : 's'}.`, ...(r.conflicts ?? []).map((c) => `  left alone: ${show(c.id)}: ${show(c.reason.replace('_', ' '))}`), ...(r.refused ? [`Not undone: ${show(r.refused)}`] : [])]
  }
  return ['Done.']
}
