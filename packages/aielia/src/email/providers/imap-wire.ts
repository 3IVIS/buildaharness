// Moved to @buildaharness/runtime/mail (mail_providers); this file keeps the old import path.
export {
  imapQuote,
  encodeMailboxName,
  decodeMailboxName,
  uidSet,
  imapDate,
  parseUntagged,
  fetchItems,
  responseCode,
  parseList,
} from '../../mail-contract.js'
export type {
  ImapToken,
  ImapUntagged,
  ListEntry,
} from '../../mail-contract.js'
