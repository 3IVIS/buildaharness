// The contract lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path.
export {
  MailPrivacySchema,
  DEFAULT_MAIL_PRIVACY,
  loadMailPrivacy,
  saveMailPrivacy,
  applyMailPrivacy,
  senderExcluded,
  folderExcluded,
  mayReadText,
  mayReadMessage,
} from '../mail-contract.js'
export type {
  MailPrivacy,
  FolderRef,
} from '../mail-contract.js'
