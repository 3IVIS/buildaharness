// Staged send with approval, the hold and undo, and the provider sender are the shared part `mail_send` (runtime/mail/mail-send.ts);
// this file keeps the old import path and the old names.
// Plans: plans/aielia_as_design_email.md, stage E4.
import type { SendEmail } from '../email.js'
import { createProviderSender as createMailProviderSender } from '../mail-contract.js'
import type { EmailProvider } from '../mail-contract.js'

export {
  EmailSendError, MAYBE_SENT_WARNING, SendCoordinator, parseAddressList, fingerprintMessage, offThreadRecipients,
} from '../mail-contract.js'
export type { StagedMessage, SendErrorCode, StagedSend, SendStatus, SendOptions } from '../mail-contract.js'

/** A `SendEmail` transport over the account's provider, for the staged-action path (`applyPendingAction`). */
export const createProviderSender = (provider: EmailProvider): SendEmail => createMailProviderSender(provider) as SendEmail
