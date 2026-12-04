/**
 * Part: the order of work when claims are verified. Pure sequencing over the app's own steps as ports; the part owns the order, the stop,
 * the progress and the fallbacks, not how a claim is checked or where a source is kept.
 *  - `runVerification`: with a repository attached the claims are searched there first, and one the repository does not settle goes on to
 *    the web (unless only the repository was asked for, the web is not available or a stop was signalled); otherwise each claim is verified
 *    on its own, a stop honoured between claims.
 *  - `verifyClaimOnWeb`: a claim with a stored passage is checked against it; one without is searched for, the first few pages are read and
 *    kept as proposed sources, and one check says whether they back it; if none does the pages are dropped and the lookup is recorded.
 */

export interface VerifyFlowEntry {
  claimId: string
  quote: string
  outcome: string
  found: string[]
  reason?: string
}

export interface VerifyFlowReport<E> {
  entries: E[]
  leftOver: number
  stopped?: boolean
}

export interface VerifyRunPorts<E extends VerifyFlowEntry> {
  hasRepos: () => boolean
  /** The repository search for these claims, one entry each. */
  searchRepos: (ids: readonly string[]) => Promise<E[]>
  /** One claim on its own (the web path); `repoOnly` says no repository is attached and none is to be searched. */
  verifyOne: (claimId: string, repoOnly: boolean) => Promise<E>
  canSearchWeb: () => boolean
}

export interface VerifyRunOptions<E> {
  repoOnly?: boolean
  shouldStop?: () => boolean
  onProgress?: (done: number, total: number) => void
  onEntry?: (entry: E) => void
}

export async function runVerification<E extends VerifyFlowEntry>(ids: readonly string[], leftOver: number, options: VerifyRunOptions<E>, ports: VerifyRunPorts<E>): Promise<VerifyFlowReport<E>> {
  const entries: E[] = []
  if (ports.hasRepos()) {
    const found = await ports.searchRepos(ids)
    for (const e of found) {
      entries.push(e.outcome === 'no_source_found' && !options.repoOnly && ports.canSearchWeb() && !options.shouldStop?.() ? await ports.verifyOne(e.claimId, false) : e)
      options.onEntry?.(entries[entries.length - 1])
      options.onProgress?.(entries.length, ids.length)
    }
    const stopped = options.shouldStop?.() === true
    return { entries, leftOver: stopped ? leftOver + ids.length - found.length : leftOver, ...(stopped ? { stopped: true } : {}) }
  }
  for (const claimId of ids) {
    if (options.shouldStop?.()) return { entries, leftOver: leftOver + ids.length - entries.length, stopped: true }
    options.onProgress?.(entries.length, ids.length)
    entries.push(await ports.verifyOne(claimId, options.repoOnly === true))
    options.onEntry?.(entries[entries.length - 1])
  }
  options.onProgress?.(entries.length, ids.length)
  return { entries, leftOver }
}

export type LookupOutcome = 'unavailable' | 'no_results' | 'none_supported'

export type VerifyCheckResult = { checked: true; verdict: string; reason: string } | { checked: false; reason?: string }

export interface VerifyOnePorts {
  /** The claim's quote, or undefined when there is no such claim. */
  quoteOf: (claimId: string) => Promise<string | undefined>
  /** Whether a source of the claim already has a passage to check against. */
  hasPassage: (claimId: string) => Promise<boolean>
  canSearch: () => boolean
  setLookup: (claimId: string, outcome: LookupOutcome, tried: string[]) => Promise<void>
  findCandidates: (claimId: string) => Promise<{ status: 'found' | 'unavailable' | 'failed'; results: { url: string; title: string }[]; reason?: string }>
  addWebSource: (url: string) => Promise<string>
  /** Reads the stored source's page; 'read' is the only status that keeps it. */
  readSource: (sourceId: string) => Promise<string>
  attachProposed: (claimId: string, sourceId: string, title: string) => Promise<void>
  dropFound: (claimId: string, sourceIds: string[]) => Promise<void>
  check: (claimId: string) => Promise<VerifyCheckResult>
}

export async function verifyClaimOnWeb<E extends VerifyFlowEntry>(claimId: string, pages: number, repoOnly: boolean, ports: VerifyOnePorts, messages: { noClaim: (claimId: string) => string; noRepository: string }): Promise<E> {
  const quote = await ports.quoteOf(claimId)
  if (quote === undefined) return { claimId, quote: '', outcome: 'could_not_check', found: [], reason: messages.noClaim(claimId) } as unknown as E
  const entry = (outcome: string, found: string[] = [], reason?: string): E => ({ claimId, quote, outcome, found, reason }) as unknown as E
  const added: string[] = []
  const tried: string[] = []
  if (!(await ports.hasPassage(claimId))) {
    if (repoOnly) return entry('cannot_search', [], messages.noRepository)
    if (!ports.canSearch()) {
      await ports.setLookup(claimId, 'unavailable', [])
      return entry('cannot_search')
    }
    const found = await ports.findCandidates(claimId)
    if (found.status !== 'found') return entry('search_failed', [], found.reason)
    if (found.results.length === 0) {
      await ports.setLookup(claimId, 'no_results', [])
      return entry('no_source_found')
    }
    for (const r of found.results.slice(0, pages)) {
      const sid = await ports.addWebSource(r.url)
      if ((await ports.readSource(sid)) !== 'read') {
        await ports.dropFound(claimId, [sid])
        continue
      }
      await ports.attachProposed(claimId, sid, r.title)
      added.push(sid)
      tried.push(r.url)
    }
    if (added.length === 0) {
      await ports.setLookup(claimId, 'no_results', [])
      return entry('no_source_found')
    }
  }
  const check = await ports.check(claimId)
  if (!check.checked) return entry('could_not_check', tried, check.reason)
  if (check.verdict === 'not_supported' && added.length > 0) {
    await ports.dropFound(claimId, added)
    await ports.setLookup(claimId, 'none_supported', tried)
    return entry('no_source_found', [], check.reason)
  }
  return entry(check.verdict, tried, check.reason)
}
