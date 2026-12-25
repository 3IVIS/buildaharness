// Staged send with approval, the hold and undo, and the provider sender are the shared part `mail_send` (runtime/mail/mail-send.ts);
// this file keeps the old import path and the old names, and gives the coordinator the app's own approval wording.
// Plans: plans/aielia_as_design_email.md, stage E4.
import { formatEmailApprovalReason } from '../email.js'
import type { SendEmail } from '../email.js'
import { SendCoordinator as MailSendCoordinator, createProviderSender as createMailProviderSender, type SendOptions as MailSendOptions } from '../mail-contract.js'
import type { EmailProvider } from '../mail-contract.js'

export {
  EmailSendError, MAYBE_SENT_WARNING, parseAddressList, fingerprintMessage, offThreadRecipients,
} from '../mail-contract.js'
export type { StagedMessage, SendErrorCode, StagedSend, SendStatus, SendOptions } from '../mail-contract.js'

/** The coordinator of the shared part, worded with the app's approval text (the same words the part has by default). */
export class SendCoordinator extends MailSendCoordinator {
  constructor(provider: EmailProvider, opts: MailSendOptions = {}) {
    super(provider, { formatApproval: formatEmailApprovalReason, ...opts })
  }
}

/** A `SendEmail` transport over the account's provider, for the staged-action path (`applyPendingAction`). */
export const createProviderSender = (provider: EmailProvider): SendEmail => createMailProviderSender(provider) as SendEmail
