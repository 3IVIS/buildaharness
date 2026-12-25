import { cleanConnection, clearOwnConnection, loadOwnConnection, saveOwnConnection } from '@buildaharness/runtime'
import { keyStorage } from './key-lock'
import type { Connection } from './connection'

/** A page's own model connection under its own key: seeded once from the chat page's, and not again after it was forgotten. */
export function pageConnection(key: string, fromChat: () => Connection | undefined = () => undefined, markShared: () => void = () => undefined) {
  const load = (): Connection | undefined => loadOwnConnection(keyStorage, key)
  const save = (c: Connection): void => {
    if (!cleanConnection(c)) return
    saveOwnConnection(keyStorage, key, c, (err) => console.warn('localStorage is unavailable — the connection will not persist.', err))
  }
  return {
    load,
    save,
    /** Forgetting on purpose also stops the page from copying the chat's connection again. */
    forget(): void {
      clearOwnConnection(keyStorage, key)
      markShared()
    },
    /** The saved connection, or on the first start a copy of the chat page's (saved, as if it had been entered here). */
    loadOrSeed(): Connection | undefined {
      const saved = load()
      if (saved) return saved
      const found = fromChat()
      if (found) save(found)
      return load()
    },
  }
}
