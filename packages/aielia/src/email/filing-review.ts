// Moved to @buildaharness/runtime/mail (mail_conversation, mail_filing, mail_chat, mail_context, mail_search); this file keeps the old import path.
export {
  existingDest,
  newDest,
  isExisting,
  isNew,
  initialChoices,
  rowsOf,
  destName,
  reviewGroups,
  setThread,
  setMany,
  movePlan,
  plannedCount,
} from '../mail-contract.js'
export type {
  Destination,
  Choice,
  Choices,
  ReviewGroup,
  MovePlan,
} from '../mail-contract.js'
