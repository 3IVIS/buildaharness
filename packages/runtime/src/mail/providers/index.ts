// The mail providers (`mail_providers`): Gmail, Microsoft Graph and IMAP over ports (a fetch-like `NetworkPort`, a `TokenSource`, an
// `ImapTransport`), plus their pure protocol helpers (MIME, IMAP wire format, presets). No node:* and no DOM imports.
export {
  utf8ToBase64, base64ToUtf8, toBase64Url, decodeEncodedWords, encodeHeaderValue, formatAddress, buildRawMessage, parseRawMessage,
  // Named apart from mail-send's strict `parseAddressList`: this one is the lenient header parser.
  parseAddressList as parseHeaderAddressList,
} from './mime'
export type { ParsedAddress, RawDraft } from './mime'
export * from './imap-wire'
export * from './imap-mime'
export * from './imap-presets'
export * from './imap'
export * from './gmail'
export * from './graph'
export * from './create'
export * from './local-source'
export * from './local-mail'
export * from './apple-mail-actions'
export * from './mail-file'
