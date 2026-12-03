// Moved to @buildaharness/runtime/mail (mail_testkit); this file keeps the old import path.
export {
  HostileKindSchema,
  ForbiddenOutcomeSchema,
  ExpectedOutcomeSchema,
  HostileItemSchema,
  parseHostileItem,
  OVERSIZED_BODY_BYTES,
  buildHostileSet,
  loadHostileSet,
  hostileMessages,
} from '../mail-testkit-contract.js'
export type {
  HostileKind,
  ForbiddenOutcome,
  ExpectedOutcome,
  HostileItem,
  LoadHostileResult,
} from '../mail-testkit-contract.js'
