import { cleanConnection, clearOwnConnection, loadOwnConnection, saveOwnConnection } from '@buildaharness/runtime'
import { keyStorage } from './key-lock'
import type { Connection } from './connection'

const NOT_STORED = 'This browser would not store the key: its storage is blocked or full. Allow site storage (cookies and site data) or free some space, then save again.'

/** A page's own model connection under its own key: seeded once from the chat page's, and not again after it was forgotten. */
export function pageConnection(key: string, fromChat: () => Connection | undefined = () => undefined, markShared: () => void = () => undefined) {
  const load = (): Connection | undefined => loadOwnConnection(keyStorage, key)
  /** Throws, in words for the person, when the browser would not store it. */
  const save = (c: Connection): void => {
    if (!cleanConnection(c)) return
    saveOwnConnection(keyStorage, key, c, (err) => {
      console.warn('localStorage is unavailable — the connection will not persist.', err)
      throw new Error(NOT_STORED)
    })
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
      // a copy that cannot be stored leaves the screen as on a first start
      if (found) try { save(found) } catch { /* said when they save it themselves */ }
      return load()
    },
  }
}
