// What the Email screens keep about accounts lives in @buildaharness/runtime/mail (mail-account-settings.ts, through ../mail-contract.ts); this file keeps the old import path.
export { localAccountId, loadLocalAccounts, saveLocalAccounts, removeLocalAccountList, loadLocalPrivacy, windowFor } from '../mail-contract.js'
export type { LocalAccountEntry } from '../mail-contract.js'
/** Which step of first run comes next: the mail account, then the AI, then ready (mail_first_run: mail-first-run.ts). */
export { nextMailFirstRunStep } from '../mail-contract.js'
export type { MailFirstRunStep, MailFirstRunState } from '../mail-contract.js'
