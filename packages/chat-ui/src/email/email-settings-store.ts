import type { RemovableSettings } from '@buildaharness/aielia'

/**
 * Where the Email screen keeps what the user set: the account list, privacy, review windows, permissions, spend totals. Nothing secret (no
 * password or token is ever written here), so it lives in this app's own storage. Reading and writing mail rules stay in the shared code.
 */
export const localStorageSettings = (): RemovableSettings => ({
  getSetting: async (k) => { try { const v = localStorage.getItem(`aielia-email.${k}`); return v ? JSON.parse(v) : undefined } catch { return undefined } },
  setSetting: async (k, v) => { try { localStorage.setItem(`aielia-email.${k}`, JSON.stringify(v)) } catch { /* not kept; it still applies for this session */ } },
  removeSetting: async (k) => { try { localStorage.removeItem(`aielia-email.${k}`) } catch { /* nothing stored that could be removed */ } },
})

