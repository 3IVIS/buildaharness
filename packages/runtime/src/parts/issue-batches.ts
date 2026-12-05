/**
 * Part: what needs the person's attention, grouped in batches and said as plain lines. The app decides which item belongs to which category from its
 * own records; this part counts the batches, says them for the answering model (a few lines per group, and how many more are open), shortens an
 * item's label, and tests whether a record's span touches a stretch of text. Pure.
 */

export interface IssueItemLike {
  label: string
  detail?: string
}

export interface IssueBatchLike {
  title: string
  items: IssueItemLike[]
  /** Items that need the person's own choice and are part of no batch action. */
  needsYourChoice?: IssueItemLike[]
}

/** A label cut to `max` characters with an ellipsis. */
export function clipItemLabel(text: string, max = 90): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Items in all batches, the ones that need a choice included. */
export function issueCount(batches: readonly IssueBatchLike[]): number {
  return batches.reduce((n, b) => n + b.items.length + (b.needsYourChoice?.length ?? 0), 0)
}

/** Whether a span touches a stretch of text; an empty stretch counts as one character wide. */
export function spanTouches(range: { start: number; end: number }, span: { start: number; end: number }): boolean {
  return span.start < Math.max(range.end, range.start + 1) && range.start < Math.max(span.end, span.start + 1)
}

/**
 * Plain lines for the answering model: each batch's title and count, at most `perGroup` items of it, how many more are open, and the items that
 * need the person's choice (`choiceLabel` goes before each). Empty when nothing is open.
 */
export function renderIssueLines(batches: readonly IssueBatchLike[], choiceLabel: string, perGroup = 15): string {
  const lines: string[] = []
  for (const batch of batches) {
    if (batch.items.length === 0 && !batch.needsYourChoice?.length) continue
    lines.push(`${batch.title} (${batch.items.length + (batch.needsYourChoice?.length ?? 0)}):`)
    for (const i of batch.items.slice(0, perGroup)) lines.push(`- ${i.label}${i.detail ? ` — ${i.detail}` : ''}`)
    if (batch.items.length > perGroup) lines.push(`- … and ${batch.items.length - perGroup} more that are open but not listed here`)
    for (const i of (batch.needsYourChoice ?? []).slice(0, perGroup)) lines.push(`- ${choiceLabel}${i.label}${i.detail ? ` — ${i.detail}` : ''}`)
  }
  return lines.join('\n')
}

/**
 * The records to check next, in text order: the factual ones that no check backs yet. Named ones are taken even when backed (the person asked
 * for them). At most `limit` are taken; how many were left over is returned.
 */
export function pickCheckTargets<C extends { id: string; kind: string; position: number }>(claims: readonly C[], claimIds: readonly string[] | undefined, limit: number, backed: (claim: C) => boolean, factualKind = 'factual'): { ids: string[]; leftOver: number } {
  const wanted = claimIds ? new Set(claimIds) : undefined
  const pool = [...claims]
    .filter((c) => c.kind === factualKind)
    .filter((c) => (wanted ? wanted.has(c.id) : !backed(c)))
    .sort((a, b) => a.position - b.position)
  return { ids: pool.slice(0, limit).map((c) => c.id), leftOver: Math.max(0, pool.length - limit) }
}
