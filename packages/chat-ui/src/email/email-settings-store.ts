import {
  DEFAULT_REVIEW_WINDOW, loadMailPrivacy, mailPrivacyKey, REVIEW_WINDOWS, reviewWindowKeys,
  type MailPrivacy, type RemovableSettings, type ReviewWindow,
} from '@buildaharness/aielia'

/**
 * Where the Email screen keeps what the user set: the account list, privacy, review windows, permissions, spend totals. Nothing secret (no
 * password or token is ever written here), so it lives in this app's own storage. Reading and writing mail rules stay in the shared code.
 */
export const localStorageSettings = (): RemovableSettings => ({
  getSetting: async (k) => { try { const v = localStorage.getItem(`aielia-email.${k}`); return v ? JSON.parse(v) : undefined } catch { return undefined } },
  setSetting: async (k, v) => { try { localStorage.setItem(`aielia-email.${k}`, JSON.stringify(v)) } catch { /* not kept; it still applies for this session */ } },
  removeSetting: async (k) => { try { localStorage.removeItem(`aielia-email.${k}`) } catch { /* nothing stored that could be removed */ } },
})

/** The accounts of this computer's mail program the user has chosen: remembered so their settings can be shown and removed. */
export interface LocalAccountEntry { id: string; label: string }
const LOCAL_KEY = 'email.local-accounts'
export const localAccountId = (id: string): string => `local:${id}`

export async function loadLocalAccounts(settings: RemovableSettings): Promise<LocalAccountEntry[]> {
  const raw = await settings.getSetting(LOCAL_KEY)
  return Array.isArray(raw) ? raw.filter((x): x is LocalAccountEntry => typeof (x as LocalAccountEntry)?.id === 'string' && typeof (x as LocalAccountEntry)?.label === 'string') : []
}
export const saveLocalAccounts = (settings: RemovableSettings, list: readonly LocalAccountEntry[]): Promise<void> => settings.setSetting(LOCAL_KEY, list)
export const removeLocalAccountList = async (settings: RemovableSettings): Promise<void> => { await settings.removeSetting?.(LOCAL_KEY) }

/** For a local account, choosing it on the setup screen is the consent to read it, so with nothing stored the read switch is on. */
export async function loadLocalPrivacy(settings: RemovableSettings, id: string): Promise<MailPrivacy> {
  const account = localAccountId(id)
  if ((await settings.getSetting(mailPrivacyKey(account))) === undefined) return { aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }
  return loadMailPrivacy(settings, account)
}

/** The stored review window of an account, else `fallback` (a signed-in account's choice at sign-in). */
export async function windowFor(settings: RemovableSettings, accountId: string, fallback: ReviewWindow = DEFAULT_REVIEW_WINDOW): Promise<ReviewWindow> {
  const stored = await settings.getSetting(reviewWindowKeys(accountId)[0]!)
  return REVIEW_WINDOWS.find((w) => w === stored) ?? fallback
}
