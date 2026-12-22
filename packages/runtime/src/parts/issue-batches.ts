/**
 * Part: what needs the person's attention, grouped in batches and said as plain lines. The app decides which item belongs to which category from its
 * own records; this part counts the batches, says them for the answering model (a few lines per group, and how many more are open), shortens an
 * item's label, and tests whether a record's span touches a stretch of text.
 *
 * A finding is one such thing with more on it: the item it is about, a severity, a reason, optionally the operations that would fix it, and a
 * dismissal that is remembered. Findings come from the app's code checks and from a model review; nothing here applies an operation. All pure
 * except the dismissals, which read and write through the store they are given.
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

export interface Finding<Op = unknown> {
  itemId: string
  /** Which check, in the app's words. */
  kind: string
  source: 'code' | 'model'
  /** One of the app's severities. */
  severity: string
  reason: string
  /** Tells apart two findings of one kind on one item (the other item of a clash, say). */
  about?: string
  /** A fingerprint of what was judged. A dismissal holds only while it stays the same. */
  basis?: string
  /** The operations that would fix it, for an operation batch. Never applied here. */
  ops?: Op[]
}

/** What a dismissal remembers: the item, the check, `about` and `basis`. Not the reason, which a model words differently each time. */
export function findingKey(f: Pick<Finding, 'itemId' | 'kind' | 'about' | 'basis'>): string {
  return JSON.stringify([f.itemId, f.kind, f.about ?? '', f.basis ?? ''])
}

/** Most severe first (`severities` is in that order), otherwise as given. A severity not listed goes last. */
export function sortFindings<F extends Pick<Finding, 'severity'>>(findings: readonly F[], severities: readonly string[]): F[] {
  const rank = (f: F): number => {
    const at = severities.indexOf(f.severity)
    return at < 0 ? severities.length : at
  }
  return [...findings].sort((a, b) => rank(a) - rank(b))
}

export interface FindingReadRules<Op> {
  itemIds: readonly string[]
  kinds: readonly string[]
  severities: readonly string[]
  /** The fingerprint of an item as it was sent to the model. The model never supplies it. */
  basisOf?: (itemId: string) => string | undefined
  /** One operation of the reply, or undefined when it is not one. Left out: operations in the reply are ignored. */
  readOp?: (raw: unknown) => Op | undefined
}

/**
 * A model review's parsed reply, `{ findings: [{ itemId, kind, severity, reason, about?, ops? }] }`, as findings; for a judge's `read`.
 * An entry naming an unknown item, kind or severity, or with no reason, is left out. One unreadable operation drops all operations of its
 * finding, so no half of a fix is offered. Undefined (not usable) when there is no list, or a list with nothing readable in it.
 */
export function readFindings<Op = never>(parsed: unknown, rules: FindingReadRules<Op>): Finding<Op>[] | undefined {
  const list = (parsed as { findings?: unknown } | null | undefined)?.findings
  if (!Array.isArray(list)) return undefined
  const out: Finding<Op>[] = []
  for (const entry of list) {
    const { itemId, kind, severity, reason, about, ops } = (entry ?? {}) as Record<string, unknown>
    if (typeof itemId !== 'string' || !rules.itemIds.includes(itemId)) continue
    if (typeof kind !== 'string' || !rules.kinds.includes(kind)) continue
    if (typeof severity !== 'string' || !rules.severities.includes(severity)) continue
    if (typeof reason !== 'string' || !reason.trim()) continue
    const finding: Finding<Op> = { itemId, kind, source: 'model', severity, reason: reason.trim() }
    if (typeof about === 'string' && about) finding.about = about
    const basis = rules.basisOf?.(itemId)
    if (basis !== undefined) finding.basis = basis
    if (rules.readOp && Array.isArray(ops) && ops.length > 0) {
      const read = ops.map((op) => rules.readOp!(op))
      if (read.every((op) => op !== undefined)) finding.ops = read as Op[]
    }
    out.push(finding)
  }
  return list.length > 0 && out.length === 0 ? undefined : out
}

/**
 * The code checks' findings and the model review's, most severe first. A review that gives null or throws loses no code finding and is
 * reported in `reviewFailed`, so "nothing found" is never said for "not looked at".
 */
export async function gatherFindings<Op>(o: {
  code: readonly Finding<Op>[]
  review?: () => Promise<readonly Finding<Op>[] | null>
  severities: readonly string[]
}): Promise<{ findings: Finding<Op>[]; reviewFailed: boolean }> {
  let reviewed: readonly Finding<Op>[] | null = []
  if (o.review) reviewed = await o.review().catch(() => null)
  return { findings: sortFindings([...o.code, ...(reviewed ?? [])], o.severities), reviewFailed: reviewed === null }
}

/** Where the dismissed keys are kept. */
export interface DismissalStore {
  read(): Promise<readonly string[]>
  write(keys: string[]): Promise<void>
}

export function createFindingDismissals(store: DismissalStore) {
  let queue: Promise<unknown> = Promise.resolve()
  function change(edit: (keys: Set<string>) => void): Promise<void> {
    const run = queue.then(async () => {
      const keys = new Set(await store.read())
      edit(keys)
      await store.write([...keys])
    })
    queue = run.catch(() => undefined)
    return run
  }
  return {
    dismiss: (f: Pick<Finding, 'itemId' | 'kind' | 'about' | 'basis'>): Promise<void> => change((keys) => void keys.add(findingKey(f))),
    restore: (f: Pick<Finding, 'itemId' | 'kind' | 'about' | 'basis'>): Promise<void> => change((keys) => void keys.delete(findingKey(f))),
    /** Which findings are open. A store that cannot be read hides nothing and says so. */
    async split<F extends Pick<Finding, 'itemId' | 'kind' | 'about' | 'basis'>>(findings: readonly F[]): Promise<{ open: F[]; dismissed: F[]; unreadable: boolean }> {
      let keys: Set<string>
      try {
        keys = new Set(await store.read())
      } catch {
        return { open: [...findings], dismissed: [], unreadable: true }
      }
      const open: F[] = []
      const dismissed: F[] = []
      for (const f of findings) (keys.has(findingKey(f)) ? dismissed : open).push(f)
      return { open, dismissed, unreadable: false }
    },
  }
}

/** Findings as issue batches, one per severity, to count and say with the functions above. */
export function findingBatches<F extends Pick<Finding, 'severity' | 'reason'>>(
  findings: readonly F[],
  words: { severities: readonly string[]; title: (severity: string) => string; label: (finding: F) => string },
): IssueBatchLike[] {
  const bySeverity = new Map<string, IssueItemLike[]>()
  for (const f of sortFindings(findings, words.severities)) {
    const items = bySeverity.get(f.severity) ?? []
    items.push({ label: words.label(f), detail: f.reason })
    bySeverity.set(f.severity, items)
  }
  return [...bySeverity].map(([severity, items]) => ({ title: words.title(severity), items }))
}
