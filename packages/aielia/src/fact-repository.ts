// Storage seam for memory lists. `MemoryService` reads and writes its fact lists (durable, session,
// pending, rejected, retired, archived, events, audit, proposals) only through a `FactRepository`;
// `KeyValueFactRepository` maps them onto today's `MemoryAdapter` keys, so the on-disk layout does not change.
// The repository, the transaction and the error are the shared part (`@buildaharness/runtime`, fact-memory-store).
// A SQLite or Dexie repository is done when it passes `runFactRepositoryContract` (fact-repository.contract.ts).
export { VersionConflictError, KeyValueFactRepository, FactTransaction } from '@buildaharness/runtime'
export type { FactChange, FactQuery, FactRepository } from '@buildaharness/runtime'
