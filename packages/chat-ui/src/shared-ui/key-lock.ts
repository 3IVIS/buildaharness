import { t } from '../messages/helpers'
import { createKeyLock } from '@buildaharness/runtime'

/**
 * Aielia's records that can hold a key in the browser: the chat page's settings and each screen's own connection. One passphrase covers all
 * of them on an origin (Email is served from its own, so it has its own lock). The lock itself is the shared `key-lock` part.
 */
export const KEY_RECORDS = ['buildaharness.personal-assistant.config', 'aielia-write.connection', 'aielia-plan.connection', 'aielia-routines.connection', 'aielia-email.connection', 'aielia.tool-servers']
export const KEY_FIELDS = ['apiKey', 'authToken', 'braveApiKey', 'githubToken', 'searchKey', 'pagesToken', 'resendApiKey', 'smtpPass']
export const KEY_LOCK_KEY = 'aielia.key-lock'
export const MIN_PASSPHRASE = 8

// `localStorage` is reached inside each call: it can throw or be missing, and each caller already handles that.
export const keyLock = createKeyLock({
  storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v), removeItem: (k) => localStorage.removeItem(k) },
  // Opened once per tab: a reload or a move to another screen does not ask again; closing the tab locks (owner, 2026-12-24).
  session: { getItem: (k) => sessionStorage.getItem(k), setItem: (k, v) => sessionStorage.setItem(k, v), removeItem: (k) => sessionStorage.removeItem(k) },
  lockKey: KEY_LOCK_KEY,
  records: KEY_RECORDS,
  fields: KEY_FIELDS,
  onFail: (err) => console.warn(t('encryptedNotSaved'), err),
})

/** Where keys are read and written; the same as `localStorage` until a passphrase is set. */
export const keyStorage = keyLock.storage
