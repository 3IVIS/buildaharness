/**
 * What the desktop Email screen keeps while another app is open: the mailbox on screen, which accounts are open and the mail already read. The
 * screen is taken away when the app is switched, so none of this may live in it. It is held in memory only (mail is never written to disk); which
 * accounts were open is written to the settings by the host (OPEN_ACCOUNTS_KEY) so that they are opened again after a restart.
 */
import { useSyncExternalStore } from 'react'
import { DEFAULT_MAIL_PERMISSIONS, type AccountRecord, type AccountSettings, type EmailProvider, type MailInvoke, type MailJobRecorder, type MailPermissions, type SpendMeter } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import type { createEmailAccountsApp } from '@buildaharness/aielia'
import type { SampleMailbox } from './sample-mode'
import type { LocalMailKit } from './EmailHost'

/** The setting that says which accounts were open: ids and labels, never mail or a secret. */
export const OPEN_ACCOUNTS_KEY = 'email.open'

export interface OpenAccounts { ids: string[]; labels: Record<string, string>; active: string }

export interface EmailSession {
  mailbox?: SampleMailbox
  chosen?: OpenAccounts
  /** Bumped when the same account's mail is read again, so the screen is drawn anew. */
  version: number
  activityTick: number
  /** The accounts that were open last are being read. */
  restoring?: Promise<void>
  /** Mail already read, by mailbox key. */
  readonly loaded: Map<string, SampleMailbox>
  readonly remote: Map<string, { rec: AccountRecord; provider: EmailProvider }>
  remoteKit?: { invoke: MailInvoke; settings: AccountSettings }
  localKit?: LocalMailKit
  accounts?: ReturnType<typeof createEmailAccountsApp>
  record?: MailJobRecorder
  meter?: SpendMeter
  meterFor?: string
  permissions: MailPermissions
  llm?: ILLMClient
  hasModel?: boolean
  /** Only the newest mailbox being read may be shown. */
  generation: number
  set: (patch: Partial<Pick<EmailSession, 'mailbox' | 'chosen' | 'version' | 'activityTick' | 'restoring' | 'localKit' | 'remoteKit'>>) => void
  subscribe: (listener: () => void) => () => void
  snapshot: () => number
}

function create(): EmailSession {
  const listeners = new Set<() => void>()
  let changes = 0
  const session: EmailSession = {
    version: 0, activityTick: 0, generation: 0, loaded: new Map(), remote: new Map(), permissions: DEFAULT_MAIL_PERMISSIONS,
    set: (patch) => { Object.assign(session, patch); changes++; for (const l of [...listeners]) l() },
    subscribe: (l) => { listeners.add(l); return () => void listeners.delete(l) },
    snapshot: () => changes,
  }
  return session
}

let held: EmailSession | undefined

/** The page's one Email session; the screen is drawn again when it changes. */
export function useEmailSession(): EmailSession {
  const session = (held ??= create())
  useSyncExternalStore(session.subscribe, session.snapshot)
  return session
}

/** As after a restart of the app. */
export function resetEmailSession(): void { held = undefined }
