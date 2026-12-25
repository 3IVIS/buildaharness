// Resolving the issues of a text one category at a time: the order and the stop between categories, and the wording of what each action reports.
// Generic over the category names and the report shape; the actions themselves (model calls, edits to the text) are the app's.

export interface ResolveReportOf<C extends string> {
  category: C
  done: number
  note: string
}

export interface ResolveAllOptions<C extends string> {
  categories?: readonly C[]
  /** After the others, also apply the prepared suggestions. */
  accept?: boolean
  onProgress?: (done: number, total: number, category: C) => void
  shouldStop?: () => boolean
}

/**
 * Every wanted category in the given order, one action each; a stop is honoured between categories (the ones already worked on keep what they did).
 * With `accept`, the `acceptCategory` action runs last.
 */
export async function resolveAllFlow<C extends string, R extends ResolveReportOf<C>>(
  order: readonly C[],
  acceptCategory: C,
  options: ResolveAllOptions<C>,
  resolveOne: (category: C) => Promise<R>,
): Promise<R[]> {
  const wanted = order.filter((c) => (options.categories ?? order).includes(c))
  const reports: R[] = []
  for (const category of wanted) {
    if (options.shouldStop?.()) return reports
    options.onProgress?.(reports.length, wanted.length, category)
    reports.push(await resolveOne(category))
  }
  if (options.accept) reports.push(await resolveOne(acceptCategory))
  return reports
}

/** What a run that prepared suggested changes reports: nothing added, or how many and where to accept them. */
export function suggestionReport<C extends string>(category: C, added: number, none: string, model?: string): ResolveReportOf<C> {
  return { category, done: added, note: added === 0 ? none : `${added} suggested change${added === 1 ? '' : 's'} added${model ? ` (${model})` : ''}. Accept them under Suggested changes.` }
}

/** What accepting all suggestions reports. */
export function acceptedReport<C extends string>(category: C, accepted: number, skipped: number): ResolveReportOf<C> {
  return { category, done: accepted, note: `${accepted} accepted${skipped > 0 ? `, ${skipped} no longer fit` : ''}. The text as it was is saved in History.` }
}

/** What a batch of checks reports. */
export function checkedReport<C extends string>(category: C, checked: number, total: number, model?: string): ResolveReportOf<C> {
  return { category, done: checked, note: total === 0 ? '' : `${checked} of ${total} checked${model ? ` (${model})` : ''}.` }
}

/** What dismissing or confirming a count of items reports. */
export function countReport<C extends string>(category: C, n: number, verb: string): ResolveReportOf<C> {
  return { category, done: n, note: n === 0 ? '' : `${n} ${verb}.` }
}

// ---- the actions of each category as data

/** What one category does. The wording is data; the order of the steps is `resolveCategoryFlow`'s. */
export type IssueRule<M, I> =
  /** Accepts every waiting suggestion. */
  | { kind: 'accept_all' }
  /** Changes the record without a model: counts what it will touch, applies the change, reports `n verb`. */
  | { kind: 'update'; count: (meta: M) => number; apply: (meta: M) => M; verb: string }
  /** One support check per claim (at most `limit`), each kept when it was made. */
  | { kind: 'check'; pick: (meta: M) => { id: string }[]; limit: number }
  /** Asks for suggestions about the items found: `instruction` has `{lines}` where the items' lines go. */
  | { kind: 'suggest'; pick: (meta: M) => I[]; empty: string; line: (item: I) => string; instruction: string; refs: (items: I[]) => Record<string, string[]>; none: string }

export type IssueRules<C extends string, M, I> = { [K in C]: IssueRule<M, I> }

export interface CategoryPorts<B, M, C extends string> {
  metaOf(bundle: B): M
  markdownOf(bundle: B): string
  save(bundle: B, meta: M): Promise<void>
  /** Prepares suggestions for an instruction (the model's call). */
  suggest(instruction: string, refs: Record<string, string[]>, model: string | undefined): Promise<{ status: string; added: readonly unknown[] }>
  acceptAll(): Promise<{ accepted: number; skipped: number }>
  /** One support check; the checked meta when it ran, otherwise undefined. */
  checkClaim(meta: M, markdown: string, claimId: string, model: string | undefined): Promise<M | undefined>
  /** The model a batch of checks reports (the writer's override or the checker model). */
  checkModel(model: string | undefined): string | undefined
  failed: string
  category: C
}

/** Resolves one category by its rule over ports: the one action each category has, as the rules table says. */
export async function resolveCategoryFlow<B, M, I, C extends string>(
  rules: IssueRules<C, M, I>,
  ports: CategoryPorts<B, M, C>,
  bundle: B,
  model: string | undefined,
): Promise<ResolveReportOf<C>> {
  const category = ports.category
  const rule = rules[category]
  const meta = ports.metaOf(bundle)
  switch (rule.kind) {
    case 'accept_all': {
      const r = await ports.acceptAll()
      return acceptedReport(category, r.accepted, r.skipped)
    }
    case 'update': {
      const n = rule.count(meta)
      await ports.save(bundle, rule.apply(meta))
      return countReport(category, n, rule.verb)
    }
    case 'check': {
      const todo = rule.pick(meta).slice(0, rule.limit)
      let next = meta
      let checked = 0
      const used = ports.checkModel(model)
      for (const c of todo) {
        const r = await ports.checkClaim(next, ports.markdownOf(bundle), c.id, model)
        if (r !== undefined) { next = r; checked++ }
      }
      if (next !== meta) await ports.save(bundle, next)
      return checkedReport(category, checked, todo.length, used)
    }
    case 'suggest': {
      const items = rule.pick(meta)
      if (items.length === 0) return { category, done: 0, note: rule.empty }
      const instruction = rule.instruction.replace('{lines}', () => items.map(rule.line).join('\n'))
      const r = await ports.suggest(instruction, rule.refs(items), model)
      if (r.status === 'failed') return { category, done: 0, note: ports.failed }
      return suggestionReport(category, r.added.length, rule.none, model)
    }
  }
}
