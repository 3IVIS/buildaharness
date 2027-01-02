import { t } from '../messages/email'
import type { RemovableSettings } from '@buildaharness/aielia'

/**
 * Where the Email screen keeps what the user set: the account list, privacy, review windows, permissions, spend totals. Nothing secret (no
 * password or token is ever written here), so it lives in this app's own storage. Reading and writing mail rules stay in the shared code.
 */
/** What a `strict` store throws when the device would not take a write. */
export const NOT_STORED = 'this device would not store it (its storage is full or blocked).'

/**
 * `strict` is for what the person set or removed themselves (accounts, privacy, switches, delete all): a write that fails is thrown, so the screen
 * says so instead of claiming it was saved or deleted. Without it (spend totals, the activity record) a failed write is let go.
 */
export const localStorageSettings = ({ strict = false }: { strict?: boolean } = {}): RemovableSettings => ({
  getSetting: async (k) => { try { const v = localStorage.getItem(`aielia-email.${k}`); return v ? JSON.parse(v) : undefined } catch { return undefined } },
  setSetting: async (k, v) => { try { localStorage.setItem(`aielia-email.${k}`, JSON.stringify(v)) } catch { if (strict) throw new Error(t('notStored')) } },
  removeSetting: async (k) => { try { localStorage.removeItem(`aielia-email.${k}`) } catch { if (strict) throw new Error(t('notStored')) } },
})

