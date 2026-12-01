/**
 * What Write tells the writer while a model call runs in the background: a short checklist for the kind of job, and the sentence for
 * the stage it is at. Pure, so the browser and desktop builds render the same words. The stages are the real boundaries of the work;
 * nothing here cycles on a timer.
 */

// The checklist, running time and newest results are the shared part (runtime, parts/work-progress); the words here are Write's.
import type { ResultLine, ResultTone, WorkPlan } from '@buildaharness/runtime'

export { checklistAt, stageSentence, elapsedText, recentResults, type WorkPlan, type StepState, type ChecklistItem, type ResultLine, type ResultTone } from '@buildaharness/runtime'

export type WorkKind =
  | 'edit' | 'draft' | 'suggest' | 'answer' | 'verify' | 'check'
  /** Any change to the article that saves the text first and reloads it after; the middle step is the action's own label. */
  | 'change'
  | 'resolve' | 'files' | 'publish' | 'prepare' | 'style' | 'import' | 'page'
  | 'other'

const PLANS: Record<WorkKind, readonly string[]> = {
  edit: ['Saving your text', 'Noting what you said', 'Saving a version to go back to', 'Asking for the edit', 'Applying the changes'],
  draft: ['Saving your text', 'Noting what you said', 'Saving a version to go back to', 'Writing the first draft', 'Putting it in the article'],
  suggest: ['Saving your text', 'Noting what you said', 'Finding changes to suggest'],
  answer: ['Reading your article', 'Writing the answer'],
  verify: ['Saving your text', 'Finding the claims to check', 'Looking things up', 'Writing up what I found'],
  check: ['Finding the factual claims', 'Summing up what I found'],
  change: [],
  resolve: ['Saving your text', 'Working through the issues', 'Updating the article'],
  files: ['Saving your text', 'Reading the files', 'Finding the claims they bear on', 'Updating the article'],
  publish: ['Saving your text', 'Rechecking the sources', 'Freezing the snapshot'],
  prepare: ['Saving your text', 'Drafting the style sheet', 'Looking for links between sections'],
  style: ['Saving your text', 'Reading the style from the text'],
  import: ['Reading the file', 'Setting up the article', 'Drafting the style sheet', 'Looking for links between sections'],
  page: ['Fetching the page', 'Setting up the article', 'Drafting the style sheet', 'Looking for links between sections'],
  other: [],
}

/** The checklist for a kind of job; empty when the job is too short to need one. A 'change' is named by the action's own `label`. */
export function workPlan(kind: WorkKind, label?: string): WorkPlan {
  if (kind === 'change') return { steps: ['Saving your text', label?.trim() || 'Making the change', 'Updating the article'] }
  return { steps: PLANS[kind] }
}

/**
 * The stretch of `after` that differs from `before`, found from the text both start and end with; null when nothing was added or changed
 * (a pure deletion leaves nothing to light). Used to light the passage a job has just written.
 */
export function changedRange(before: string, after: string): { start: number; end: number } | null {
  if (before === after) return null
  let start = 0
  const max = Math.min(before.length, after.length)
  while (start < max && before[start] === after[start]) start++
  let tail = 0
  while (tail < max - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const end = after.length - tail
  return end > start ? { start, end } : null
}

/**
 * The passage to light after a job changed the text: the changed range, unless it is most of the text (a first draft, a full rewrite),
 * where lighting it would only tint the whole article and point at nothing.
 */
export function litRange(before: string, after: string, maxShare = 0.7): { start: number; end: number } | null {
  const r = changedRange(before, after)
  return r && (r.end - r.start) / Math.max(1, after.length) <= maxShare ? r : null
}

const OUTCOME_WORDS: Record<string, { word: string; tone: ResultTone }> = {
  supported: { word: 'Backed', tone: 'good' },
  partly_supported: { word: 'Partly backed', tone: 'warn' },
  contradicted: { word: 'Contradicted', tone: 'bad' },
  not_supported: { word: 'Not backed', tone: 'warn' },
  no_source_found: { word: 'No source found', tone: 'warn' },
  cannot_search: { word: 'Could not search', tone: 'warn' },
  search_failed: { word: 'Search failed', tone: 'bad' },
  could_not_check: { word: 'Could not check', tone: 'warn' },
}

/** The line for one checked claim: what came of it, then the claim cut to `max` characters. */
export function claimResultLine(outcome: string, quote: string, max = 70): ResultLine {
  const o = OUTCOME_WORDS[outcome] ?? { word: 'Checked', tone: 'warn' as const }
  const q = quote.replace(/\s+/g, ' ').trim()
  return { text: `${o.word}: ${q.length > max ? `${q.slice(0, max - 1)}…` : q}`, tone: o.tone }
}
