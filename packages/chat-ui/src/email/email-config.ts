import { nextMailFirstRunStep, type MailFirstRunState, type MailFirstRunStep } from '@buildaharness/aielia'
import { keyStorage } from '../shared-ui/key-lock'
import { cleanConnection, type WriteConnection } from '../write/write-config'

/**
 * Email's own model connection. Email runs on its own origin (decision 2), so it never reads the Chat or Write key: the key is entered here on first
 * run and kept in this browser only. The shape is Write's (OpenRouter first), stored under Email's own key.
 */
export type EmailConnection = WriteConnection

const STORAGE_KEY = 'aielia-email.connection'

export function loadEmailConnection(): EmailConnection | undefined {
  try {
    const raw = keyStorage.getItem(STORAGE_KEY)
    return raw ? cleanConnection(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

export function saveEmailConnection(c: EmailConnection): void {
  const cleaned = cleanConnection(c)
  if (!cleaned) return
  try { keyStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned)) } catch (err) { console.warn('localStorage is unavailable — the connection will not persist.', err) }
}

export function clearEmailConnection(): void {
  try { keyStorage.removeItem(STORAGE_KEY) } catch { /* nothing stored that could be removed */ }
}

/** The steps of first run, in order: the shared step logic (`nextMailFirstRunStep`, @buildaharness/runtime/mail) under this app's old names. */
export type FirstRunStep = MailFirstRunStep
export type FirstRunState = MailFirstRunState
/** Which step is next: the mail account first, then the AI, then the app. */
export const nextFirstRunStep = nextMailFirstRunStep
