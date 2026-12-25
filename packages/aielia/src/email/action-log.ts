// The action log, undo and bulk preview are the shared part `mail_change` (runtime/mail/mail-change.ts); this file keeps the old
// import path and the old names. Plans: plans/aielia_as_design_email.md, stage E4.
import type { ActionContext as MailActionContext, MailAction } from '../mail-contract.js'
import type { EmailCache } from '../mail-contract.js'

export {
  BULK_CEILING_PER_TURN, EmailActionError, TurnCeiling, EmailActionLog, describeChange, applyToState, previewChange, applyChange, undoAction,
} from '../mail-contract.js'
export type { EmailChange, MessageState, ActionEntry, PreviewRow, BulkPreview, UndoConflict, UndoResult } from '../mail-contract.js'
export type EmailAction = MailAction

/** The part's context, with the app's own cache (which has more than the three calls the part makes). */
export interface ActionContext extends MailActionContext { cache: EmailCache }
