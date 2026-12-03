import { findNearest } from './text-anchor'

/**
 * Part: records that quote the text (a claim: the sentence it is about, and where it was), and the links between records, following an edit of
 * the text with no model. A record whose quote is no longer in the text, and that a person did not confirm, goes with its sentence (and the
 * links that end at it); the others find their quote again nearest where it was. A proposed link between two sections goes when either section
 * changed: its reason was written about the text as it was. Confirmed or drawn links stay. Pure.
 */

export interface QuotedRule {
  /** The field that holds the quote (`quote`). */
  quoteField: string
  /** The field that holds the offset of the quote in the text (`position`). */
  positionField: string
  /** The field that says a person confirmed the record, so it is never dropped with its sentence (`confirmed`). */
  keptField?: string
}

export interface LinkEnd {
  type: string
  id: string
}

export interface FollowResult<C> {
  records: C[]
  /** The ids of the records that went. */
  gone: string[]
}

/** Where a quote is now: the occurrence nearest where it was, or where it was when it is nowhere (a reworded sentence keeps its place until it is found). */
export function nearestOccurrence(markdown: string, quote: string, was: number): number {
  const at = findNearest(markdown, quote, was)
  return at === -1 ? was : at
}

/** `dropGone: false` keeps every record (a later step finds the records again from the text and needs the old ones to match them to). */
export function followQuotedRecords<C extends { id: string }>(records: readonly C[], markdown: string, rule: QuotedRule, options: { dropGone?: boolean } = {}): FollowResult<C> {
  const get = (c: C, field: string): unknown => (c as Record<string, unknown>)[field]
  const gone = options.dropGone === false ? [] : records.filter((c) => !(rule.keptField && get(c, rule.keptField)) && !markdown.includes(String(get(c, rule.quoteField)))).map((c) => c.id)
  const dropped = new Set(gone)
  return {
    records: records.filter((c) => !dropped.has(c.id)).map((c) => ({ ...c, [rule.positionField]: nearestOccurrence(markdown, String(get(c, rule.quoteField)), Number(get(c, rule.positionField))) })),
    gone,
  }
}

/** The links that do not end at any of the ids (whichever end, whatever its type). */
export function dropLinksTo<L extends { from: LinkEnd; to: LinkEnd }>(links: readonly L[], ids: readonly string[]): L[] {
  const gone = new Set(ids)
  return links.filter((l) => !gone.has(l.from.id) && !gone.has(l.to.id))
}

/** The links without the proposed ones between two sections of which one changed. */
export function dropStaleProposedLinks<L extends { from: LinkEnd; to: LinkEnd }>(links: readonly L[], changedSectionIds: readonly string[], rule: { originField: string; proposed: string; sectionType: string }): L[] {
  const changed = new Set(changedSectionIds)
  return links.filter((l) => !((l as Record<string, unknown>)[rule.originField] === rule.proposed && l.from.type === rule.sectionType && l.to.type === rule.sectionType && (changed.has(l.from.id) || changed.has(l.to.id))))
}
