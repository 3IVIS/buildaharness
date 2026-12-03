// Moved to @buildaharness/runtime/mail (mail_data); this file keeps the old import path.
export {
  MailPermissionsSchema,
  DEFAULT_MAIL_PERMISSIONS,
  MAIL_PERMISSIONS_KEY,
  mailPrivacyKey,
  loadMailPermissions,
  saveMailPermissions,
  REVOKE_STEPS,
  revokeInstructions,
  disconnectAccount,
  deleteAllMailData,
} from '../mail-contract.js'
export type {
  MailPermissions,
  RemovableSettings,
  MailDataDeps,
  DisconnectResult,
} from '../mail-contract.js'
