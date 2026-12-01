/**
 * Where an app keeps small saved values (permissions, running totals, profiles), by key. The app supplies it over its own
 * storage; the parts and the apps' own modules read and write through it. A key never written reads as undefined.
 */
export interface SettingsStore {
  getSetting(key: string): Promise<unknown>
  setSetting(key: string, value: unknown): Promise<void>
}

/** A store that lives as long as the object: for tests, and for values that are rebuilt on the next start. */
export function createMemorySettingsStore(): SettingsStore {
  const values = new Map<string, unknown>()
  return {
    getSetting: async (key) => values.get(key),
    setSetting: async (key, value) => { values.set(key, value) },
  }
}
