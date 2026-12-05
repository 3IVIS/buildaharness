/**
 * The consent gate: has the user accepted this version of the terms, and recording that they did. The version the user accepted
 * is kept through a port (a file, localStorage, a settings key); the text is shown by the surface. A new version asks once more.
 * No Node, no DOM. A store that cannot be read counts as "not accepted"; one that cannot be written is ignored (the gate
 * returns on the next start).
 */

/** Where the accepted version is kept. Sync on purpose: a first paint and a terminal start both need the answer at once. */
export interface ConsentStore {
  /** The version last accepted, or undefined when none, or when the record cannot be read. */
  read(): string | undefined
  write(version: string, acceptedAt: string): void
}

/** True when the store holds exactly this version. */
export function hasConsented(store: ConsentStore, version: string): boolean {
  try {
    return store.read() === version
  } catch {
    return false
  }
}

/** Records that this version was accepted. A store that fails to write is ignored. */
export function recordConsent(store: ConsentStore, version: string, now: () => Date = () => new Date()): void {
  try {
    store.write(version, now().toISOString())
  } catch {
    // Unwritable: the gate asks again next start.
  }
}

/**
 * Runs the gate once: shows the notice if this version has not been accepted and the session can be asked, then records it.
 * Returns true when it was shown and accepted. `show` resolves when the user accepted.
 */
export async function runConsentGate(options: { store: ConsentStore; version: string; canAsk: boolean; show: () => Promise<void>; now?: () => Date }): Promise<boolean> {
  if (!options.canAsk || hasConsented(options.store, options.version)) return false
  await options.show()
  recordConsent(options.store, options.version, options.now)
  return true
}

/** A consent store over a key-value storage such as `localStorage`: the version is the stored string. */
export function createStorageConsentStore(storage: Pick<Storage, 'getItem' | 'setItem'>, key: string): ConsentStore {
  return {
    read: () => storage.getItem(key) ?? undefined,
    write: (version) => storage.setItem(key, version),
  }
}
