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
  return { category, done: checked, note: `${checked} of ${total} checked${model ? ` (${model})` : ''}.` }
}

/** What dismissing or confirming a count of items reports. */
export function countReport<C extends string>(category: C, n: number, verb: string): ResolveReportOf<C> {
  return { category, done: n, note: `${n} ${verb}.` }
}
