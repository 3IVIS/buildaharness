// Connecting an IMAP account lives in @buildaharness/runtime/mail (mail-imap-sign-in.ts, through ../mail-contract.ts). It runs over an `ImapPlatform`:
// what is bound to the desktop app stays here, the transport that talks to Rust (`TauriImapTransport`, which holds the password in the keychain)
// and the Rust command that removes a stored password. This file keeps the old import path and signatures, which take `invoke`.
import {
  ImapSignInError, resolveImapServer, describeImapFailure, buildImapProvider as buildWith, reopenImapAccount as reopenWith,
  signInImap as signInWith, removeImapAccount as removeWith, suggestImapSettings,
  type AccountRecord, type AccountStore, type AccountPermissions, type ImapPlatform, type ImapSignInInput, type ImapSuggestion,
} from '../mail-contract.js'
import { TauriImapTransport, mapImapError } from './providers/tauri-imap-transport.js'
import type { EmailProvider } from '../mail-contract.js'
import type { MailInvoke } from './tauri-mail-client.js'

export { ImapSignInError, resolveImapServer, describeImapFailure, suggestImapSettings }
export type { ImapSignInInput, ImapSuggestion }

/** The desktop platform: transports that go through Rust, and the keychain removal command. */
export function tauriImapPlatform(invoke: MailInvoke): ImapPlatform {
  return {
    transportFor: (id, s) => new TauriImapTransport(invoke, id, { host: s.imapHost, port: s.imapPort }, { host: s.smtpHost, port: s.smtpPort }, { kind: 'password', user: s.user }),
    clearPassword: async (accountId) => { try { await invoke('mail_imap_clear_password', { accountId }) } catch (e) { throw mapImapError(e) } },
  }
}

/** Build the provider for a saved account (the password is already in the keychain). Wrapped so a switched-off action is refused before the server. */
export function buildImapProvider(invoke: MailInvoke, rec: AccountRecord, permissions?: () => AccountPermissions): EmailProvider {
  return buildWith(tauriImapPlatform(invoke), rec, permissions)
}

/** The server hosts must be registered with Rust again after every start (the allow-list is in memory); the password is not touched. */
export async function reopenImapAccount(invoke: MailInvoke, rec: AccountRecord): Promise<EmailProvider> {
  return reopenWith(tauriImapPlatform(invoke), rec)
}

export interface ImapSignInDeps { invoke: MailInvoke; store: AccountStore; newId?: () => string; now?: () => Date }

/** Connect one account. Returns the saved record and a ready provider; on failure nothing is left in the keychain or the store. */
export async function signInImap(deps: ImapSignInDeps, input: ImapSignInInput): Promise<{ record: AccountRecord; provider: EmailProvider }> {
  return signInWith({ platform: tauriImapPlatform(deps.invoke), store: deps.store, ...(deps.newId ? { newId: deps.newId } : {}), ...(deps.now ? { now: deps.now } : {}) }, input)
}

/** Sign out and forget: the password leaves the keychain, then the record is removed. */
export async function removeImapAccount(deps: ImapSignInDeps, id: string): Promise<void> {
  await removeWith({ platform: tauriImapPlatform(deps.invoke), store: deps.store }, id)
}
