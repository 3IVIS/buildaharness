/**
 * Part: verifying claims against an attached repository, in order, over ports. The repository is indexed once per reader (the index is kept,
 * and dropped again when it failed or was only partly readable); a repository with too many unreadable files is refused rather than searched,
 * because the claims about the missing files would read as "no source found"; the claims go in batches, a stop is honoured between batches,
 * progress is reported before each batch, a batch whose search throws marks its claims `could_not_check` with the reason, and each result is recorded.
 *
 * Pure over its ports: no node:* and no DOM imports. The reader, the index, the search loop and the storage are the app's.
 */

export interface RepoIndexLike {
  unreadable: number
  listed: number
}

export interface SearchEntryLike {
  claimId: string
  quote: string
  outcome: string
  found: string[]
  reason?: string
}

export interface RepoSearchPorts<Reader, Index extends RepoIndexLike, Result extends { id: string }, Entry extends SearchEntryLike> {
  /** The reader of the attached repositories (several are searched as one). */
  reader(): Reader
  /** The index kept for this reader, if any. */
  cachedIndex(reader: Reader): Promise<Index> | undefined
  /** Starts indexing and keeps the promise. */
  startIndex(reader: Reader): Promise<Index>
  dropIndex(reader: Reader): void
  /** The claims of one batch as they stand now (a claim that is gone is skipped). */
  claimsOf(ids: readonly string[]): Promise<{ id: string; quote: string }[]>
  /** The model's search over one batch. */
  search(index: Index, claims: { id: string; quote: string }[]): Promise<Result[]>
  record(reader: Reader, index: Index, result: Result, quote: string): Promise<Entry>
}

export interface RepoSearchOptions {
  batchSize?: number
  shouldStop?: () => boolean
  onProgress?: (done: number, total: number) => void
}

export async function runRepoSearch<Reader, Index extends RepoIndexLike, Result extends { id: string }, Entry extends SearchEntryLike>(
  ids: readonly string[],
  options: RepoSearchOptions,
  ports: RepoSearchPorts<Reader, Index, Result, Entry>,
): Promise<Entry[]> {
  const reader = ports.reader()
  const pending = ports.cachedIndex(reader) ?? ports.startIndex(reader)
  let index: Index
  try { index = await pending } catch (e) { ports.dropIndex(reader); throw e }
  // A repository read only in part would turn claims about the missing files into "no source found", so it is refused rather than searched.
  if (index.unreadable > Math.max(5, index.listed * 0.05)) {
    ports.dropIndex(reader)
    throw new Error(`${index.unreadable} of the repository's ${index.listed} files could not be read, so it was not searched (for GitHub, this usually means requests are being limited: add a GitHub token in Settings and try again).`)
  }
  const entries: Entry[] = []
  const size = Math.max(1, options.batchSize ?? 25)
  for (let i = 0; i < ids.length; i += size) {
    if (options.shouldStop?.()) break
    options.onProgress?.(entries.length, ids.length)
    const claims = await ports.claimsOf(ids.slice(i, i + size))
    let results: Result[]
    try {
      results = await ports.search(index, claims)
    } catch (e) {
      for (const c of claims) entries.push({ claimId: c.id, quote: c.quote, outcome: 'could_not_check', found: [], reason: `The repository search could not run: ${e instanceof Error ? e.message : String(e)}` } as unknown as Entry)
      continue
    }
    for (const r of results) entries.push(await ports.record(reader, index, r, claims.find((c) => c.id === r.id)?.quote ?? ''))
  }
  return entries
}
