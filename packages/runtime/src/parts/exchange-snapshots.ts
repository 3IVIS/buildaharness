// What an app keeps beside a conversation (a goal tree, say) as it stood before each recent message that changed it, so that taking
// the exchange back takes back what it added there too. Found by the message, not a position: compaction rewrites positions.
// Shared part (parts.session_store). No node:* and no DOM imports.

export interface ExchangeSnapshotStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

/** How many messages back an exchange can be taken back with its snapshot. */
export const EXCHANGE_SNAPSHOTS_KEPT = 20

/** `value` is left out for a message that changed nothing, kept only so that it is not mistaken for an earlier message with the same words. */
type Snapshot<V> = { message: string; value?: V }

async function read<V>(store: ExchangeSnapshotStore, key: string): Promise<Snapshot<V>[]> {
  return ((await store.get(key)) as Snapshot<V>[] | null | undefined) ?? []
}

/** The message is kept as a mark only: a snapshot must not be a second copy of what was typed or attached. */
function mark(message: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < message.length; i++) {
    const c = message.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x85ebca6b)
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${message.length}`
}

/**
 * Records what a message did: `before` is kept when the message changed it (`after` differs). A conversation that never touches it stores
 * nothing. A call that carries on the same message (`continuing`: an answer, a yes) keeps the older snapshot when there is one.
 */
export async function keepSnapshot<V>(store: ExchangeSnapshotStore, key: string, message: string, before: V, after: V, continuing = false): Promise<void> {
  const value = JSON.stringify(before)
  const changed = value !== JSON.stringify(after)
  const list = await read<V>(store, key)
  if (!changed && (list.length === 0 || continuing)) return
  const id = mark(message)
  if (continuing && list.at(-1)?.message === id && list.at(-1)!.value !== undefined) return
  const entry: Snapshot<V> = changed ? { message: id, value: JSON.parse(value) as V } : { message: id }
  await store.set(key, [...list, entry].slice(-EXCHANGE_SNAPSHOTS_KEPT))
}

/**
 * The exchanges holding `removed` messages were taken back: returns the value from before the earliest change they made and forgets
 * their snapshots. Undefined when they changed nothing, or nothing was kept for them (then nothing should be changed).
 */
export async function takeSnapshotBefore<V>(store: ExchangeSnapshotStore, key: string, removed: readonly string[]): Promise<{ value: V } | undefined> {
  const list = await read<V>(store, key)
  let at = list.length
  // Newest first, so a message said twice gives back the snapshot of its latest saying.
  for (const message of [...removed].reverse().map(mark)) {
    let i = at - 1
    while (i >= 0 && list[i]!.message !== message) i--
    if (i >= 0) at = i
  }
  if (at === list.length) return undefined
  const changed = list.slice(at).find((s) => s.value !== undefined)
  if (at === 0) await store.delete(key)
  else await store.set(key, list.slice(0, at))
  return changed ? { value: changed.value as V } : undefined
}
