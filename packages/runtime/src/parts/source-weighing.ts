// Sources of a tool turn: which tool results count as a source and how each is quoted (an excerpt rule per group of tools), and the
// once-per-turn weighing of the sources against the answer. Generic over the source type and the assessment; what a source looks like,
// which model judges it and how a note reads stay the app's. Pure: no node:* and no DOM imports.

/** One group of tools whose results are sources: `key` names the thing read (a path, a query, a URL). */
export interface SourceExcerptRule {
  tools: readonly string[]
  key(input: Record<string, unknown>): string
}

export interface SourceExcerpts<S> {
  /** The source for one tool result, or undefined when the tool is not one whose results are sources. */
  from(tool: string, input: Record<string, unknown>, resultText: string): S | undefined
  /** Adds that source to `sources` (nothing for another tool); true when one was added. */
  push(sources: S[], tool: string, input: Record<string, unknown>, resultText: string): boolean
}

/** The excerpt rules of an app: the first rule naming the tool applies; the excerpt is the first `excerptChars` of the result. */
export function createSourceExcerpts<S>(config: {
  rules: readonly SourceExcerptRule[]
  excerptChars: number
  make(tool: string, key: string, excerpt: string): S
}): SourceExcerpts<S> {
  const from: SourceExcerpts<S>['from'] = (tool, input, resultText) => {
    const rule = config.rules.find((r) => r.tools.includes(tool))
    return rule ? config.make(tool, rule.key(input), resultText.slice(0, config.excerptChars)) : undefined
  }
  return {
    from,
    push(sources, tool, input, resultText) {
      const source = from(tool, input, resultText)
      if (source === undefined) return false
      sources.push(source)
      return true
    },
  }
}

/** What weighing the sources found. */
export interface SourceWeighing<A> {
  assessments: A[]
  /** The answer already took the assessment into account: nothing to send back. */
  weighed: boolean
}

/**
 * The turn's weigher: the first judged weighing is recorded in the stores that carry it (the turn's own, and the harness's when it has
 * a place for observations) and, when the answer leaned on a less reliable source, comes back as the note to answer again with. A
 * second call in the same turn, or a weighing that could not be made, does nothing. One weigher per turn.
 */
export function createSourceWeigher<A, W extends SourceWeighing<A>, Ctx = unknown>(ports: {
  /** Judge the finished answer against the turn's sources; undefined when it could not be judged (tried again on the next answer). */
  assess(answer: string): Promise<W | undefined | null>
  record(store: unknown, assessments: A[]): void
  /** The turn's own evidence store. */
  turnStore: unknown
  /** The harness's evidence store for this call, when there is one (and it can take observations). */
  harnessStore?(ctx: Ctx): unknown | undefined
  /** The note for an answer that did not weigh the sources. */
  render(weighing: W): string
}): (answer: string, ctx: Ctx) => Promise<string | undefined> {
  let weighed = false
  return async (answer, ctx) => {
    if (weighed) return undefined
    const weighing = await ports.assess(answer)
    if (!weighing) return undefined
    weighed = true
    if (weighing.assessments.length > 0) {
      ports.record(ports.turnStore, weighing.assessments)
      const harness = ports.harnessStore?.(ctx)
      if (harness !== undefined) ports.record(harness, weighing.assessments)
    }
    return weighing.weighed ? undefined : ports.render(weighing)
  }
}
