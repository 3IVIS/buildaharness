// createMemory: the interface of blueprint section 5, as far as it is built. Stage 1 is the record: messages and actions.
import { MemoryError } from './errors.js'
import type { NewEntry, Position, Query, RecordStore } from './store.js'
import { screenText, screenValue, type Redact } from './screen.js'
import type {
  Action, ActionInput, Capabilities, Id, Iso, MemoryExport, Message, Outcome, Page, PageOptions, RecordMessage, Scope, TimelineEntry,
} from './types.js'
import { at } from './in-memory-store.js'

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 1000
const MAX_RESULT_CHARS = 4000
/** Where messages added without a conversation go. */
export const NO_CONVERSATION = 'default'

export interface MemoryOptions {
  store: RecordStore
  /** The host's own redaction, applied after the built-in formats. */
  redact?: Redact
  now?: () => Date
  newId?: () => Id
  /** Told when recording a tool call failed. The tool's own result is returned all the same. */
  onError?: (error: unknown) => void
}

export interface RecordFilters extends PageOptions {
  filters: Scope
  since?: Iso
  until?: Iso
}

/** A tool as a function, or an object with `execute` (the Vercel AI SDK shape). */
type Tool = ((...args: never[]) => unknown) | { execute?: (...args: never[]) => unknown }

export type MemoryClient = ReturnType<typeof createMemory>

export function createMemory(options: MemoryOptions) {
  const { store, redact } = options
  const now = options.now ?? (() => new Date())
  const newId = options.newId ?? (() => globalThis.crypto.randomUUID())

  function user(scope: Scope): string {
    if (typeof scope?.userId !== 'string' || scope.userId === '') throw new MemoryError('Invalid', 'userId is required')
    return scope.userId
  }

  /** One spelling for every time, so that they sort as text. */
  function time(value: Iso | undefined): Iso {
    const date = value === undefined ? now() : new Date(value)
    if (Number.isNaN(date.getTime())) throw new MemoryError('Invalid', `not a time: ${value}`)
    return date.toISOString()
  }

  const ownScope = (scope: Scope): Scope => ({
    userId: user(scope),
    ...(scope.agentId !== undefined && { agentId: scope.agentId }),
    ...(scope.runId !== undefined && { runId: scope.runId }),
  })

  async function page(o: RecordFilters, extra: Partial<Query> = {}): Promise<Page<TimelineEntry>> {
    const limit = Math.min(Math.max(1, Math.floor(o.limit ?? DEFAULT_LIMIT)), MAX_LIMIT)
    // One more than asked for, to know whether there is a next page.
    const found = await store.query({
      userId: user(o.filters),
      agentId: o.filters.agentId,
      conversationId: o.filters.runId,
      since: o.since === undefined ? undefined : time(o.since),
      until: o.until === undefined ? undefined : time(o.until),
      after: o.cursor === undefined ? undefined : readCursor(o.cursor),
      ...extra,
      limit: limit + 1,
    })
    const results = found.slice(0, limit)
    const last = results.at(-1)
    return found.length > limit && last ? { results, cursor: writeCursor({ at: at(last), conversationId: last.conversationId, seq: last.seq }) } : { results }
  }

  function actionEntry(input: ActionInput, scope: Scope): NewEntry {
    const own = ownScope(scope)
    if (!input.tool) throw new MemoryError('Invalid', 'an action needs a tool')
    const result = input.result === undefined ? undefined : screenText(input.result, redact).slice(0, MAX_RESULT_CHARS)
    return {
      kind: 'action',
      id: input.id ?? newId(),
      scope: own,
      actor: input.actor ?? own.agentId ?? 'agent',
      conversationId: own.runId ?? NO_CONVERSATION,
      tool: input.tool,
      summary: screenText(input.summary, redact),
      outcome: input.outcome,
      observedBy: input.observedBy,
      startedAt: time(input.startedAt),
      ...(input.endedAt !== undefined && { endedAt: time(input.endedAt) }),
      ...(input.args !== undefined && { args: screenValue(input.args, redact) }),
      ...(result !== undefined && { result }),
      ...(input.requestedBy !== undefined && { requestedBy: input.requestedBy }),
      ...(input.approval !== undefined && { approval: input.approval }),
      ...(input.undoes !== undefined && { undoes: input.undoes }),
    }
  }

  async function recordAction(input: ActionInput, scope: Scope): Promise<Action> {
    const entry = actionEntry(input, scope)
    const [stored] = await store.append([entry])
    return (stored ?? (await store.get(entry.scope.userId, entry.id))) as Action
  }

  function wrap(name: string, run: (...args: unknown[]) => unknown, scope: Scope): (...args: unknown[]) => Promise<unknown> {
    return async (...args) => {
      const startedAt = time(undefined)
      const record = async (outcome: Outcome, result: unknown): Promise<void> => {
        try {
          await recordAction(
            { tool: name, summary: `${name}: ${outcome}`, args: args[0], result: asText(result), outcome, observedBy: 'runtime', startedAt, endedAt: time(undefined) },
            scope,
          )
        } catch (error) {
          options.onError?.(error)
        }
      }
      let value: unknown
      try {
        value = await run(...args)
      } catch (error) {
        await record('failed', error instanceof Error ? error.message : error)
        throw error
      }
      await record('succeeded', value)
      return value
    }
  }

  return {
    /** Stores what was said. Working memories out of it is stage 3. */
    async add(input: string | Message[], o: Scope & { timestamp?: Iso }): Promise<{ results: never[] }> {
      const scope = ownScope(o)
      const messages: Message[] = typeof input === 'string' ? [{ role: 'user', content: input }] : input
      const entries: NewEntry[] = []
      for (const m of messages) {
        if (m.private) continue
        const text = screenText(m.content, redact)
        if (!text) continue
        entries.push({
          kind: 'message',
          id: m.id ?? newId(),
          scope,
          conversationId: scope.runId ?? NO_CONVERSATION,
          role: m.role,
          ...(m.name !== undefined && { name: m.name }),
          text,
          at: time(m.timestamp ?? o.timestamp),
        })
      }
      await store.append(entries)
      return { results: [] }
    },

    async readRecord(o: RecordFilters): Promise<Page<RecordMessage>> {
      return (await page(o, { kind: 'message' })) as Page<RecordMessage>
    },

    timeline(o: RecordFilters): Promise<Page<TimelineEntry>> {
      return page(o)
    },

    recordAction,

    async actions(o: RecordFilters & { tool?: string; outcome?: Outcome }): Promise<Page<Action>> {
      return (await page(o, { kind: 'action', tool: o.tool, outcome: o.outcome })) as Page<Action>
    },

    /** The same tools, each call recorded as it really ended. */
    trackTools<T extends Record<string, Tool>>(tools: T, o: Scope): T {
      ownScope(o)
      return Object.fromEntries(
        Object.entries(tools).map(([name, tool]) => {
          if (typeof tool === 'function') return [name, wrap(name, tool as (...a: unknown[]) => unknown, o)]
          if (!tool.execute) return [name, tool]
          return [name, { ...tool, execute: wrap(name, tool.execute.bind(tool) as (...a: unknown[]) => unknown, o) }]
        }),
      ) as T
    },

    async deleteAll(o: { filters: Scope; erase?: boolean }): Promise<void> {
      await store.remove({ userId: user(o.filters), agentId: o.filters.agentId, conversationId: o.filters.runId }, { erase: o.erase })
    },

    async export(o: RecordFilters): Promise<MemoryExport> {
      const { results, cursor } = await page(o)
      return { schemaVersion: 1, entries: results, ...(cursor !== undefined && { cursor }) }
    },

    /** Brings exported entries into one user's memory. Running it again adds nothing twice. */
    async import(data: MemoryExport, o: { filters: Scope }): Promise<{ added: number; skipped: number }> {
      const userId = user(o.filters)
      if (data.schemaVersion !== 1) throw new MemoryError('NotSupported', `export version ${String(data.schemaVersion)}`)
      const entries = data.entries.map((e): TimelineEntry => {
        const scope = { ...e.scope, userId }
        if (e.kind === 'message') return { ...e, scope, text: screenText(e.text, redact), at: time(e.at) }
        return {
          ...e,
          scope,
          summary: screenText(e.summary, redact),
          startedAt: time(e.startedAt),
          ...(e.args !== undefined && { args: screenValue(e.args, redact) }),
          ...(e.result !== undefined && { result: screenText(e.result, redact) }),
        }
      })
      const added = await store.restore(entries)
      // Skipped: already there, or its number in that conversation is taken by something else.
      return { added, skipped: entries.length - added }
    },

    async capabilities(): Promise<Capabilities> {
      return { record: true, actions: true, search: false, memories: false, approval: false, provenance: false, undo: false, questions: false }
    },

    close(): Promise<void> {
      return store.close()
    },
  }
}

function asText(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const writeCursor = (p: Position): string => encodeURIComponent(JSON.stringify([p.at, p.conversationId, p.seq]))

function readCursor(cursor: string): Position {
  try {
    const [at, conversationId, seq] = JSON.parse(decodeURIComponent(cursor)) as [string, string, number]
    if (typeof at === 'string' && typeof conversationId === 'string' && Number.isInteger(seq)) return { at, conversationId, seq }
  } catch {
    // falls through
  }
  throw new MemoryError('Invalid', 'not a cursor')
}
