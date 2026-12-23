// About what "Check all" and "Resolve all" will cost and how long they take, from the open issues and this writer's earlier calls.
// The arithmetic is the shared `estimateRun`; this only says which calls each action makes. No node:* / DOM imports: the browser bundles it.
import { describeEstimate, estimateRun, type JobRecord, type ModelPricing, type PlannedCalls } from '@buildaharness/runtime'
import { collectIssues, checkableClaims, type IssueCategory } from './article-issues.js'
import type { ArticleMeta } from './article-model.js'

/** The most claims one press checks (see the `checkable` rule of the resolver). */
const CHECK_LIMIT = 25
const ASKS_FOR_EDITS: readonly IssueCategory[] = ['comments', 'unsupported', 'sections']

/** Milliseconds for one call, from finished checks and resolutions; undefined until there are enough. */
function msPerCall(records: readonly JobRecord[]): number | undefined {
  const used = records.filter((r) => (r.kind === 'resolve' || r.kind === 'check') && r.outcome === 'done' && r.calls > 0)
  return used.length >= 3 ? used.reduce((n, r) => n + r.ms, 0) / used.reduce((n, r) => n + r.calls, 0) : undefined
}

/** `what` is one issue group, or `all`. Undefined when the action makes no model call. */
export function estimateResolve(
  what: IssueCategory | 'all',
  meta: ArticleMeta,
  articleChars: number,
  history: { byType: { id: string; usd: number; calls: number }[]; records: readonly JobRecord[] },
  pricing: ModelPricing,
): string | undefined {
  const present = new Set(collectIssues(meta).map((b) => b.category))
  const wanted = (c: IssueCategory): boolean => (what === 'all' || what === c) && present.has(c)
  const planned: PlannedCalls[] = []
  if (wanted('checkable')) {
    const claims = checkableClaims(meta).slice(0, CHECK_LIMIT)
    const passages = meta.sources.reduce((n, s) => n + (s.passage?.length ?? 0), 0) / Math.max(1, meta.sources.length)
    planned.push({ callType: 'support', calls: claims.length, inputTokens: 500 + Math.ceil(passages / 4), outputTokens: 150, seconds: 4 })
  }
  const edits = ASKS_FOR_EDITS.filter(wanted).length
  if (edits) planned.push({ callType: 'edits', calls: edits, inputTokens: 1000 + Math.ceil(articleChars / 4), outputTokens: 800, seconds: 20 })
  const byType = Object.fromEntries(history.byType.map((t) => [t.id, t]))
  const estimate = estimateRun(planned, { byType, msPerCall: msPerCall(history.records) }, pricing)
  return estimate.calls > 0 ? describeEstimate(estimate) : undefined
}
