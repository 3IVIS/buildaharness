// A project never holds a secret. The loader refuses any file that contains a provider key in a format it knows. The shapes are
// patterns of the key formats themselves (a fixed prefix and a long run of key characters), not words of any language.
//
// The provider key prefixes are the ones the setup wizard checks (packages/aielia provider-setup: sk-ant-, sk-or-, sk-); aielia is
// above this package, so the prefixes are written here and the runtime's own `checkApiKeyFormat` decides whether a candidate has
// the shape of a key. The other patterns are the ones the app generator already refuses in what it writes.
import { checkApiKeyFormat, type KeyRule } from '@buildaharness/runtime'

const PROVIDER_PREFIXES: readonly KeyRule[] = [
  { prefix: 'sk-ant-', wrongMessage: '' },
  { prefix: 'sk-or-', wrongMessage: '' },
  { prefix: 'sk-', rejects: [], wrongMessage: '' },
]

/** A run of key characters that starts at a word edge with a provider prefix. */
const PROVIDER_CANDIDATE = /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g

const OTHER_SECRETS: readonly { kind: string; pattern: RegExp }[] = [
  { kind: 'a cloud access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'a code-host token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
  { kind: 'a chat-service token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { kind: 'a bearer token', pattern: /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/ },
  { kind: 'a private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
]

/** What kind of secret `text` contains, or null. Never returns the secret itself. */
export function findSecret(text: string): string | null {
  for (const match of text.matchAll(PROVIDER_CANDIDATE)) {
    if (PROVIDER_PREFIXES.some((rule) => checkApiKeyFormat({ rule }, match[0]) === null)) return 'a model provider key'
  }
  for (const { kind, pattern } of OTHER_SECRETS) if (pattern.test(text)) return kind
  return null
}
