/**
 * Part: the notes a run leaves for its proposer. A strategy switch becomes a hint looked up by the strategy's name (a fallback for an unknown
 * one); a reviewer's verdict becomes a revision note only when it is one worth a second answer: the top severity always, the middle severity
 * only from one lens (the one that says a real success criterion is not covered). The hint table, the prefix and every sentence are the app's.
 */

/** The hint for a strategy, or the fallback when the table has none. */
export function strategyHintFor(hints: Record<string, string>, fallback: string, strategy: string): string {
  return hints[strategy] ?? fallback
}

export interface VerdictLike {
  severity: string
  lens: string
  summary: string
}

export interface RevisionRule {
  /** Always worth a second answer. */
  alwaysSeverity: string
  /** Worth one only from `mediumLens`. */
  mediumSeverity: string
  mediumLens: string
}

/** The note (prefix + summary) for a verdict worth a second answer, else null. */
export function revisionNoteFor(verdict: VerdictLike, prefix: string, rule: RevisionRule): string | null {
  if (verdict.severity === rule.alwaysSeverity || (verdict.severity === rule.mediumSeverity && verdict.lens === rule.mediumLens)) {
    return `${prefix}${verdict.summary}`
  }
  return null
}
