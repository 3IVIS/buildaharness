import { createMailboxEmailAppWith, organiseActionsWith, type MailboxEmailActionsOf, type MailboxEmailAppOf } from '../mail-contract.js'
import { sendKind as sharedSendKind, junkMoveKind as sharedJunkMoveKind, organiseKind as sharedOrganiseKind } from '../mail-contract.js'
import type { EmailProvider } from '../mail-contract.js'
import { runMailOrganiseTool, type OrganiseDeps } from './organise-tools.js'
import type { EmailReplyDraft } from './draft.js'
import type { MailJobRecorder } from './mail-spend.js'
import type { EmailWorkbench } from './workbench.js'

/**
 * Email behind the shared app-to-screen interface. The actions, their inputs and the approval kinds are the shared part `mail_app`
 * (runtime/mail/mail-app.ts, through ../mail-contract.ts); this file keeps the old import path and binds this app's tool policy as the
 * part's organising call, and the app's draft record. Moving and sending are approval kinds: an action only puts them up, and the surface's
 * `resolve`, called for a person, is what runs them. No `node:*` and no DOM imports.
 */

export { resultOf, EMAIL_ACTION_INPUTS, JUNK_MOVE_KIND, SEND_KIND, ORGANISE_KIND } from '../mail-contract.js'
export type { EmailAppEvent, EmailDecision, EmailActionName, OrganiseOutcome } from '../mail-contract.js'

export type MailboxEmailActions = MailboxEmailActionsOf<EmailReplyDraft>
export type MailboxEmailApp = MailboxEmailAppOf<EmailReplyDraft>

/** The app of one open mailbox. Without a workbench (no model) only search is there: `describe()` says which actions exist. */
export function createMailboxEmailApp(o: { provider: EmailProvider; workbench?: EmailWorkbench; record?: MailJobRecorder }): MailboxEmailApp {
  return createMailboxEmailAppWith<EmailReplyDraft>(o, runMailOrganiseTool)
}

/** A spam move already proposed in the organise session: approving confirms exactly that pending change. */
export const junkMoveKind = sharedJunkMoveKind
/** Any organising change waiting for a person (a bulk change, or one proposed after mail was read). */
export const organiseKind = sharedOrganiseKind
/** A message staged in a `SendCoordinator`, which stays the only thing that sends (the shared part `mail_send`). */
export const sendKind = sharedSendKind

/** The organise and undo actions over one organise session, behind this app's tool policy. */
export function organiseActions(deps: OrganiseDeps) {
  return organiseActionsWith(deps, runMailOrganiseTool)
}
