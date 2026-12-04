/** One thing a turn read: the tool and its target. */
export interface ReadSource {
  tool: string
  path: string
}

export interface SourcesReadRecord {
  /** What the session's earlier turns read, oldest first. */
  get(sessionId: string): string[]
  /** Adds what a turn read (a repeat of the newest entry is not added again); only the newest `limit` entries are kept. */
  note(sessionId: string, sources: readonly ReadSource[] | undefined): void
  /** Forgets a session's record (the conversation ended). */
  clear(sessionId: string): void
}

/**
 * What each session's turns have read, in memory only, for the check of a later reply: a correct answer about a file read last turn must not
 * look like an unverified outside fact. The entry is `tool: target`.
 */
export function createSourcesReadRecord(limit = 60): SourcesReadRecord {
  const bySession = new Map<string, string[]>()
  return {
    get: (sessionId) => bySession.get(sessionId) ?? [],
    note(sessionId, sources) {
      if (!sources || sources.length === 0) return
      const known = bySession.get(sessionId) ?? []
      for (const src of sources) {
        const entry = `${src.tool}: ${src.path}`
        if (known[known.length - 1] !== entry) known.push(entry)
      }
      bySession.set(sessionId, known.slice(-limit))
    },
    clear: (sessionId) => { bySession.delete(sessionId) },
  }
}
