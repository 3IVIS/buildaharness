import { createMailAccountsApp, type MailAccountsActions, type MailAccountsApp, type MailSettingsAccount as SharedSettingsAccount, type SignInResult as SharedSignInResult, type EmailProvider, type AccountPermissions } from '../mail-contract.js'
import { ACCOUNT_ACTION_INPUTS as SHARED_INPUTS, type AccountActionName as SharedActionName } from '../mail-contract.js'
import { tauriImapPlatform } from './imap-sign-in.js'
import type { RemovableSettings } from '../mail-contract.js'
import type { MailPrivacy } from '../mail-contract.js'
import type { MailInvoke } from './tauri-mail-client.js'

/**
 * Connecting accounts and the Email settings behind the shared app-to-screen interface. The app itself lives in @buildaharness/runtime/mail
 * (mail-accounts-app.ts, through ../mail-contract.ts); this file keeps the old import path and what is bound to the desktop app: Rust's `invoke`,
 * through which an IMAP account is reached and its password kept in the keychain. No `node:*` and no DOM imports.
 */
export type MailSettingsAccount = SharedSettingsAccount
export type SignInResult = SharedSignInResult
export type AccountActionName = SharedActionName
export const ACCOUNT_ACTION_INPUTS = SHARED_INPUTS

/** What the surface gives: where things are kept, and the desktop pieces that only a surface has. */
export interface EmailAccountsDeps {
  settings: RemovableSettings
  /** Rust's commands (keychain, mail servers). Absent where signing in is not available. Read at each call, so it may arrive later. */
  invoke: () => MailInvoke | undefined
  /** The spend meter, if one is running: reset by "delete everything". */
  spend?: () => { reset(): void } | undefined
  /** Called before a changed privacy setting is saved, so a mailbox already open stops reading what was just excluded at once. */
  onPrivacy?: (id: string, privacy: MailPrivacy) => void
}

export type EmailAccountsActions = MailAccountsActions
export type EmailAccountsApp = MailAccountsApp

/**
 * The connect and settings app. `providerOf` gives the live provider a sign-in or a reopen just built: a provider is not data, so it never goes
 * through a result; the surface opens the mailbox with it.
 */
export function createEmailAccountsApp(deps: EmailAccountsDeps): { app: EmailAccountsApp; providerOf(id: string): EmailProvider | undefined; restrictSwitches(id: string, next: AccountPermissions): void } {
  return createMailAccountsApp({
    settings: deps.settings,
    platform: () => { const invoke = deps.invoke(); return invoke ? tauriImapPlatform(invoke) : undefined },
    ...(deps.spend ? { spend: deps.spend } : {}),
    ...(deps.onPrivacy ? { onPrivacy: deps.onPrivacy } : {}),
  })
}
