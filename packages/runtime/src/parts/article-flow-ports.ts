// The ports objects of the verification flows of an article service, built over the service's accessors: the repositories attached per article
// and the index kept per reader, and the ports of the repo search, the recording of its results and the web verification of one claim with the
// article id bound once. The service supplies accessors (functions that take the id first); the order of the flows stays in their own parts.
// Shared part (parts.article_flow_ports). Pure: no node:* and no DOM imports.
import type { RecordSearchPorts, SearchResultLike } from './repo-search-record'
import type { RepoIndexLike, RepoSearchPorts, SearchEntryLike } from './repo-search-verify'
import type { VerifyCheckResult, VerifyOnePorts } from './claim-verify-flow'

/** An accessor table with its first argument (the article id) taken away. */
export type WithoutId<T> = { [K in keyof T]: T[K] extends (id: string, ...args: infer A) => infer R ? (...args: A) => R : T[K] }

/** Gives each function of the table the id as its first argument already. */
export function bindId<T extends { [name: string]: (id: string, ...args: never[]) => unknown }>(id: string, methods: T): WithoutId<T> {
  const bound: Record<string, unknown> = {}
  for (const [name, fn] of Object.entries(methods)) bound[name] = (...args: unknown[]) => (fn as (id: string, ...a: unknown[]) => unknown)(id, ...args)
  return bound as WithoutId<T>
}

export interface RepoSessions<R extends { name: string }, I> {
  /** Hands a repository to the article; the same name replaces the earlier reader. */
  attach(id: string, reader: R): void
  detach(id: string, name: string): void
  names(id: string): string[]
  count(id: string): number
  /** The reader of the attached repositories: the only one itself, several searched as one. */
  reader(id: string): R
  cachedIndex(reader: R): Promise<I> | undefined
  /** Starts indexing the reader and keeps the promise. */
  startIndex(reader: R): Promise<I>
  dropIndex(reader: R): void
}

/** The repositories attached per article, and the index kept per reader (readers hold browser handles and tokens, so they are never stored). */
export function createRepoSessions<R extends { name: string }, I>(config: { combine: (readers: R[]) => R; buildIndex: (reader: R) => Promise<I> }): RepoSessions<R, I> {
  const repos = new Map<string, R[]>()
  const indexes = new WeakMap<object, Promise<I>>()
  const of = (id: string): R[] => repos.get(id) ?? []
  return {
    attach: (id, reader) => void repos.set(id, [...of(id).filter((r) => r.name !== reader.name), reader]),
    detach: (id, name) => void repos.set(id, of(id).filter((r) => r.name !== name)),
    names: (id) => of(id).map((r) => r.name),
    count: (id) => of(id).length,
    reader: (id) => (of(id).length === 1 ? of(id)[0]! : config.combine(of(id))),
    cachedIndex: (reader) => indexes.get(reader),
    startIndex: (reader) => {
      const index = config.buildIndex(reader)
      indexes.set(reader, index)
      return index
    },
    dropIndex: (reader) => void indexes.delete(reader),
  }
}

/** The ports of the repo search for one article: its reader and index from the sessions, the rest from the accessors. */
export function repoSearchPorts<R extends { name: string }, I extends RepoIndexLike, Result extends { id: string }, Entry extends SearchEntryLike>(
  sessions: RepoSessions<R, I>,
  id: string,
  accessors: {
    claimQuotes(ids: readonly string[]): Promise<{ id: string; quote: string }[]>
    search(index: I, claims: { id: string; quote: string }[]): Promise<Result[]>
    record(reader: R, index: I, result: Result, quote: string): Promise<Entry>
  },
): RepoSearchPorts<R, I, Result, Entry> {
  return {
    reader: () => sessions.reader(id),
    cachedIndex: (reader) => sessions.cachedIndex(reader),
    startIndex: (reader) => sessions.startIndex(reader),
    dropIndex: (reader) => sessions.dropIndex(reader),
    claimsOf: accessors.claimQuotes,
    search: accessors.search,
    record: accessors.record,
  }
}

/** The ports of recording one search result against the article (accessors take the id first). */
export function repoRecordPorts<R extends { name: string; addressOf?: (file: string) => string }, I extends { text(file: string): string | undefined }>(
  id: string,
  reader: R,
  index: I,
  maxPassageChars: number,
  accessors: {
    setLookup(id: string, claimId: string, outcome: 'no_results', tried: string[]): Promise<void>
    addCodeSource(id: string, input: { address: string; passage: string; note: string }): Promise<string>
    attachProposed(id: string, claimId: string, sourceId: string, title: string): Promise<void>
    settle(id: string, claimId: string, verdict: string, reason: string, addedSourceIds: string[]): Promise<void>
  },
): RecordSearchPorts {
  const at = bindId(id, accessors)
  return {
    fileText: (file) => index.text(file),
    addressOf: (file) => reader.addressOf?.(file) ?? `${reader.name}/${file}`,
    repoName: reader.name,
    maxPassageChars,
    setLookup: at.setLookup,
    addCodeSource: at.addCodeSource,
    attachProposed: at.attachProposed,
    settle: at.settle,
  }
}

/** The ports of verifying one claim on the web, for one article. */
export function webVerifyPorts(
  id: string,
  accessors: {
    claimQuote(id: string, claimId: string): Promise<string | undefined>
    hasPassage(id: string, claimId: string): Promise<boolean>
    canSearch(): boolean
    setLookup: VerifyOnePorts['setLookup'] extends (...args: infer A) => infer R ? (id: string, ...args: A) => R : never
    findCandidates(id: string, claimId: string): ReturnType<VerifyOnePorts['findCandidates']>
    addWebSource(id: string, url: string): Promise<string>
    readSource(id: string, sourceId: string): Promise<string>
    attachProposed(id: string, claimId: string, sourceId: string, title: string): Promise<void>
    dropFound(id: string, claimId: string, sourceIds: string[]): Promise<void>
    check(id: string, claimId: string): Promise<VerifyCheckResult>
  },
): VerifyOnePorts {
  return {
    quoteOf: (claimId) => accessors.claimQuote(id, claimId),
    hasPassage: (claimId) => accessors.hasPassage(id, claimId),
    canSearch: accessors.canSearch,
    setLookup: (claimId, outcome, tried) => accessors.setLookup(id, claimId, outcome, tried),
    findCandidates: (claimId) => accessors.findCandidates(id, claimId),
    addWebSource: (url) => accessors.addWebSource(id, url),
    readSource: (sourceId) => accessors.readSource(id, sourceId),
    attachProposed: (claimId, sourceId, title) => accessors.attachProposed(id, claimId, sourceId, title),
    dropFound: (claimId, sourceIds) => accessors.dropFound(id, claimId, sourceIds),
    check: (claimId) => accessors.check(id, claimId),
  }
}

export type { SearchResultLike }
