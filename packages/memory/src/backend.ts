// What another memory framework implements (blueprint section 6), and the two ways of using one.
//
// Governed (`createMemory({ index })`): our records are the truth and the backend is one more way of searching them. It
// is given approved memory text only, and what it returns is filtered against our records before use.
//
// Direct (`directMemory(backend)`): their records are the truth. What needs our records is reported as not supported.
import { MemoryError } from './errors.js'
import { screenText, type Redact } from './screen.js'
import { wrapNotes, type Context } from './context.js'
import type { Capabilities, Id, Iso, Memory, Message, Scope } from './types.js'

export interface BackendItem {
  id: string
  memory: string
  score?: number
  createdAt?: Iso
  updatedAt?: Iso
  metadata?: Record<string, unknown>
}

export interface Backend {
  name: string
  /** With `infer: false` the text is stored as it is; otherwise the backend reads the messages its own way. */
  add(input: string | Message[], scope: Scope, o: { infer: boolean; metadata?: Record<string, unknown> }): Promise<BackendItem[]>
  search(query: string, scope: Scope, limit: number): Promise<BackendItem[]>
  get(id: string): Promise<BackendItem | undefined>
  getAll(scope: Scope): Promise<BackendItem[]>
  update(id: string, text: string): Promise<void>
  /** `erased` is false when the backend still holds the text somewhere, such as a history of its own. */
  delete(id: string): Promise<{ erased: boolean }>
  deleteAll(scope: Scope): Promise<void>
}

const unsupported = (name: string, what: string): never => {
  throw new MemoryError('NotSupported', `${what} needs our own records: ${name} in direct mode does not have it`)
}

/** Their framework behind our method names. Secrets of known shapes are still removed before anything is sent. */
export function directMemory(backend: Backend, o: { redact?: Redact; onError?: (error: unknown) => void } = {}) {
  const screened = (input: string | Message[]): string | Message[] => {
    if (typeof input === 'string') return screenText(input, o.redact)
    return input.filter((m) => !m.private).map((m) => ({ ...m, content: screenText(m.content, o.redact) })).filter((m) => m.content)
  }
  const userOf = (scope: Scope): Scope => {
    if (typeof scope?.userId !== 'string' || scope.userId === '') throw new MemoryError('Invalid', 'userId is required')
    return scope
  }
  const search = (query: string, options: { filters: Scope; topK?: number }): Promise<BackendItem[]> =>
    backend.search(query, userOf(options.filters), Math.min(Math.max(1, options.topK ?? 10), 100))

  return {
    async add(input: string | Message[], options: Scope & { infer?: boolean; metadata?: Record<string, unknown> }): Promise<{ results: BackendItem[] }> {
      const { infer, metadata, ...scope } = options
      const said = screened(input)
      if (said.length === 0) return { results: [] }
      return { results: await backend.add(said, userOf(scope), { infer: infer ?? true, metadata }) }
    },
    async search(query: string, options: { filters: Scope; topK?: number }): Promise<{ results: BackendItem[] }> {
      return { results: await search(query, options) }
    },
    /** As with our own records, recall fails open: a backend that is down leaves the prompt without notes. */
    async buildContext(query: string, options: { filters: Scope; topK?: number; budgetChars?: number }): Promise<Context> {
      let found: BackendItem[] = []
      try {
        found = await search(query, options)
      } catch (error) {
        o.onError?.(error)
      }
      const memories = found.map((item) => ({ confirmed: false, memory: asMemory(item, options.filters) }))
      return wrapNotes({ memories, hits: [], replaced: new Map(), ask: [] }, options.budgetChars ?? 4000)
    },
    get: (id: Id): Promise<BackendItem | undefined> => backend.get(id),
    async getAll(options: { filters: Scope }): Promise<{ results: BackendItem[] }> {
      return { results: await backend.getAll(userOf(options.filters)) }
    },
    async update(id: Id, patch: { memory: string }): Promise<void> {
      const text = screenText(patch.memory, o.redact)
      if (!text) throw new MemoryError('Invalid', 'nothing left to remember')
      await backend.update(id, text)
    },
    async delete(id: Id, options: { erase?: boolean } = {}): Promise<void> {
      const { erased } = await backend.delete(id)
      if (options.erase && !erased) throw new MemoryError('NotSupported', `deleted, but ${backend.name} still holds the text`)
    },
    deleteAll: (options: { filters: Scope }): Promise<void> => backend.deleteAll(userOf(options.filters)),
    async pending(): Promise<never> {
      return unsupported(backend.name, 'approval')
    },
    async confirm(): Promise<never> {
      return unsupported(backend.name, 'approval')
    },
    async reject(): Promise<never> {
      return unsupported(backend.name, 'approval')
    },
    async why(): Promise<never> {
      return unsupported(backend.name, 'provenance')
    },
    async undo(): Promise<never> {
      return unsupported(backend.name, 'undo')
    },
    async capabilities(): Promise<Capabilities> {
      return { record: false, actions: false, search: true, memories: true, approval: false, provenance: false, undo: false, questions: false }
    },
  }
}

function asMemory(item: BackendItem, scope: Scope): Memory {
  const at = item.createdAt ?? new Date(0).toISOString()
  return {
    id: item.id, memory: item.memory, appliesWhen: [], status: 'active', strength: 'possible', lifetime: 'lasting',
    origin: 'user', how: 'said', scope, createdAt: at, updatedAt: item.updatedAt ?? at,
  }
}
