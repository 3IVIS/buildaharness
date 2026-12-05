// Small helpers every screen of an app needs and none should write twice: a remembered on/off preference, an id remembered for the device, a
// fresh id, the "has the person ever chosen how to reach a model" check, and a minutes:seconds clock. The key-value port may throw (private mode,
// quota, no window); these never do.
import type { KeyValuePort } from './connection-sharing'

/** A remembered preference that is on only when stored as '1'; a store that fails reads as off. */
export function readFlagPref(store: KeyValuePort, key: string): boolean {
  try {
    return store.getItem(key) === '1'
  } catch {
    return false
  }
}

/** Remembers a preference as '1' or '0'; a store that fails just means it is not remembered. */
export function writeFlagPref(store: KeyValuePort, key: string, value: boolean): void {
  try {
    store.setItem(key, value ? '1' : '0')
  } catch {
    // preference simply isn't remembered
  }
}

/** A fresh id: a UUID where the platform has one. */
export function newId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
}

/** The id kept under `key`, made and kept the first time; a fresh one each time when the store fails. */
export function rememberedId(store: KeyValuePort, key: string, make: () => string = newId): string {
  try {
    const saved = store.getItem(key)
    if (saved) return saved
    const fresh = make()
    store.setItem(key, fresh)
    return fresh
  } catch {
    return make()
  }
}

/**
 * True when the person has never chosen how to reach a model: none of `chosenKeys` is persisted, and none of `pinnedKeys` is pinned (or counted as set)
 * by a build-time value.
 */
export function isFirstRun<K extends string>(persisted: Partial<Record<K, unknown>>, pinned: ReadonlySet<K>, chosenKeys: readonly K[], pinnedKeys: readonly K[]): boolean {
  if (chosenKeys.some((k) => persisted[k] !== undefined)) return false
  return !pinnedKeys.some((k) => pinned.has(k))
}

/** Whole seconds as m:ss. */
export function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
