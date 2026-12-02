// Moved to @buildaharness/runtime/mail (mail_providers); this file keeps the old import path.
export {
  utf8ToBase64,
  base64ToUtf8,
  toBase64Url,
  decodeEncodedWords,
  encodeHeaderValue,
  parseHeaderAddressList as parseAddressList,
  formatAddress,
  buildRawMessage,
  parseRawMessage,
} from '../../mail-contract.js'
export type {
  ParsedAddress,
  RawDraft,
} from '../../mail-contract.js'
