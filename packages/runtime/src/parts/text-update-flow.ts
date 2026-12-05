// What happens after a writer's text changed, as parts of a flow over ports: the one-line-per-section account of an edit that a model judges
// the effect of, and the pass that extracts claims, checks each one that needs it and then checks the whole text for consistency. The app keeps
// its own metadata, claim and result types and supplies the model calls as ports; nothing here reads text or calls a model itself.

/** One line per changed section: its heading, how it read before (or that it is new) and how it reads now. */
export function editSummary<S extends { id: string; heading: string }>(
  changedIds: readonly string[],
  oldById: ReadonlyMap<string, S>,
  newSections: readonly S[],
  beforeText: (old: S) => string,
  afterText: (now: S) => string,
): string {
  return changedIds
    .map((sid) => {
      const old = oldById.get(sid)
      const now = newSections.find((s) => s.id === sid)!
      return `Section "${now.heading}". Before: ${old ? beforeText(old) : '(new section)'} After: ${afterText(now)}`
    })
    .join('\n')
}

/** What the extraction step reports: whether it produced claims, and which ones are new and which were matched to an earlier one. */
export interface ExtractionLike {
  status: string
  added: readonly string[]
  matched: readonly string[]
}

export interface ExtractCheckPorts<Meta, Claim, Extraction extends ExtractionLike, Check extends { meta: Meta; status: string }, Consistency extends { meta: Meta }> {
  /** The model call that finds the claims in the text. */
  extract(meta: Meta): Promise<Extraction>
  /** The metadata with the extracted claims in it (called only when extraction succeeded). */
  applyExtraction(meta: Meta, extraction: Extraction): Meta
  claimOf(meta: Meta, claimId: string): Claim | undefined
  /** Whether the claim has to be checked now (text the model wrote, not yet supported). */
  needsCheck(claim: Claim): boolean
  /** The model call that checks one claim against its sources. */
  check(meta: Meta, claimId: string): Promise<Check>
  /** The model call that checks the whole text for consistency (called only when extraction succeeded). */
  consistency(meta: Meta): Promise<Consistency>
}

/** The result of the pass: the metadata, and what each step reported (the app files them in its own outcome). */
export interface ExtractCheckResult<Meta, Extraction, Consistency> {
  meta: Meta
  extraction: Extraction
  autoChecks: { claimId: string; status: string }[]
  consistency?: Consistency
}

/** Extract, then check each added or matched claim that needs it, then check consistency. A step that fails is the port's to report: its part of the metadata stays as it was. */
export async function extractAndCheckFlow<Meta, Claim, Extraction extends ExtractionLike, Check extends { meta: Meta; status: string }, Consistency extends { meta: Meta }>(
  start: Meta,
  ports: ExtractCheckPorts<Meta, Claim, Extraction, Check, Consistency>,
): Promise<ExtractCheckResult<Meta, Extraction, Consistency>> {
  let meta = start
  const extraction = await ports.extract(meta)
  const extracted = extraction.status === 'extracted'
  if (extracted) meta = ports.applyExtraction(meta, extraction)
  const autoChecks: { claimId: string; status: string }[] = []
  for (const claimId of [...extraction.added, ...extraction.matched]) {
    const claim = ports.claimOf(meta, claimId)
    if (!claim || !ports.needsCheck(claim)) continue
    const check = await ports.check(meta, claimId)
    autoChecks.push({ claimId, status: check.status })
    meta = check.meta
  }
  let consistency: Consistency | undefined
  if (extracted) {
    consistency = await ports.consistency(meta)
    meta = consistency.meta
  }
  return { meta, extraction, autoChecks, ...(consistency ? { consistency } : {}) }
}
