import { keyLock, KEY_RECORDS } from './shared-ui/key-lock'
import { safeStorage } from './shared-ui/safe-storage'
import { PLAN_SEEDED_KEY, ROUTINES_SEEDED_KEY, SEEDED_KEY } from './shared-settings'

/** Names of the browser databases the chat keeps (memory, checkpoints, experience). Write's articles live in a different database and are not touched. */
export const CHAT_DATABASES = [
  'buildaharness-memory-personal-assistant',
  'buildaharness-memory-personal-assistant-checkpoints',
  'buildaharness-experience-personal-assistant',
  'buildaharness-memory-personal-assistant-reminders',
  'personal-assistant-memory',
  'buildaharness-memory-personal-assistant-images',
  'buildaharness-memory-personal-assistant-projects',
  'buildaharness-memory-personal-assistant-external',
]

/** Every record a screen keeps a key or token in (`KEY_RECORDS`, which key-records.test.ts holds against the source), the lock over them, and the marks that a page was already given a copy of the chat's. */
export function deleteStoredKeys(storage: Pick<Storage, 'removeItem'> = safeStorage): void {
  // The lock first: it forgets the secrets kept behind a passphrase, which removing the records would leave.
  try { keyLock.forget() } catch { /* nothing was stored */ }
  for (const key of [...KEY_RECORDS, SEEDED_KEY, PLAN_SEEDED_KEY, ROUTINES_SEEDED_KEY]) {
    try { storage.removeItem(key) } catch { /* nothing was stored */ }
  }
}

function deleteDatabase(factory: IDBFactory, name: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => resolve()
    try {
      const req = factory.deleteDatabase(name)
      req.onsuccess = done
      req.onerror = done
      req.onblocked = () => setTimeout(done, timeoutMs)
      setTimeout(done, timeoutMs)
    } catch {
      resolve()
    }
  })
}

/** Removes everything the chat keeps in this browser: its databases and the listed localStorage keys. Never throws; storage that is unavailable has nothing to remove. */
export async function deleteChatData(opts: { localKeys: string[]; storage?: Pick<Storage, 'removeItem'>; factory?: IDBFactory; timeoutMs?: number }): Promise<void> {
  const factory = opts.factory ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined)
  if (factory) await Promise.all(CHAT_DATABASES.map((n) => deleteDatabase(factory, n, opts.timeoutMs ?? 2000)))
  for (const key of opts.localKeys) {
    try { (opts.storage ?? localStorage).removeItem(key) } catch { /* nothing was stored */ }
  }
}
