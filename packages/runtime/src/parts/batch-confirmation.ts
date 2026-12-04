// The stored confirmation of a batch turn: when the projection of a batch is large, the probed results are kept under a key while the
// person decides, so approving resumes without probing again and declining can still show what was found. Generic over the resolution
// type; the key prefix, the id source and (optionally) a versioned format are parameters. Pure: no node:* and no DOM imports.

import type { Format } from './versioned-format'

/** What the round trip needs: the turn's request, and where the batch stood at the gate. */
export interface BatchConfirmationState<R> {
  userMessage: string
  systemPrompt: string
  sessionId: string
  probedResults: R[]
  remainingItems: string[]
  /** The projection computed at the gate, carried across so a resume or a decline reports the same number. */
  projectedTotal: number
}

export interface BatchConfirmationStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

export interface BatchConfirmation<R> {
  /** Stores the state under a fresh id and returns the id (the pause's `pendingActionId`). */
  save(turn: { userMessage: string; systemPrompt: string; sessionId: string }, gate: { probedResults: R[]; remainingItems: string[]; projectedTotal: number }): Promise<string>
  /** The stored state, or undefined when there is none (or, with a format, when it cannot be read completely). */
  load(id: string): Promise<BatchConfirmationState<R> | undefined>
  discard(id: string): Promise<void>
  keyFor(id: string): string
}

export const BATCH_CONFIRMATION_PREFIX = 'batch-pending:'

/**
 * Without `format` the state is stored exactly as it is (fields in the order of BatchConfirmationState, no version field): the shape
 * Aielia has always stored. With a format (`defineFormat`), it is written with its version and read back through the upgrade steps.
 */
export function createBatchConfirmation<R>(config: {
  store: BatchConfirmationStore
  prefix?: string
  newId?: () => string
  format?: Format<BatchConfirmationState<R>>
}): BatchConfirmation<R> {
  const prefix = config.prefix ?? BATCH_CONFIRMATION_PREFIX
  const newId = config.newId ?? (() => crypto.randomUUID())
  const keyFor = (id: string): string => `${prefix}${id}`
  return {
    keyFor,
    async save(turn, gate) {
      const id = newId()
      const state: BatchConfirmationState<R> = {
        userMessage: turn.userMessage,
        systemPrompt: turn.systemPrompt,
        sessionId: turn.sessionId,
        probedResults: gate.probedResults,
        remainingItems: gate.remainingItems,
        projectedTotal: gate.projectedTotal,
      }
      await config.store.set(keyFor(id), config.format ? config.format.write(state) : state)
      return id
    },
    async load(id) {
      const raw = await config.store.get(keyFor(id))
      if (raw === undefined || raw === null) return undefined
      if (!config.format) return raw as BatchConfirmationState<R>
      const read = config.format.read(raw)
      return read.ok ? read.value : undefined
    },
    discard: (id) => config.store.delete(keyFor(id)),
  }
}
