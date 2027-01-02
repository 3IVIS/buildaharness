/**
 * Provider and API-key setup: cleaning a pasted key, an offline check of its shape, a live check against the provider, and
 * whether the app has the credentials its chosen backend needs. The providers are data the app supplies; no Node, no DOM
 * (`fetch` is a parameter).
 */
import { messages } from '../i18n'

const english = {
  nothingPasted: 'Nothing was pasted. Copy the key from the provider’s website and paste it here.',
  hasSpaces: 'That contains spaces — an API key is a single unbroken string. Make sure you copied only the key.',
  tooShort: 'That looks too short to be a full API key. Make sure you copied the whole thing.',
  unreachable: 'Couldn’t reach {name} to check the key — are you online? You can continue anyway and it will be tried on your first message.',
  refused: '{name} didn’t accept that key. Check that you copied all of it and that it hasn’t been deleted.',
  unexpected: '{name} answered with an unexpected error (HTTP {status}), so the key couldn’t be checked. You can continue anyway.',
}
const t = messages('runtime.key-check', english)

export interface KeyRule {
  /** What a valid key starts with. */
  prefix: string
  /** Prefixes that belong to another provider, with what to tell the user; a key that starts with one is refused. */
  rejects?: { prefix: string; message?: string }[]
  /** Shown when the key does not start with `prefix` (or a reject without its own message matched). */
  wrongMessage: string
}

export interface KeyProvider {
  /** Plain-language name shown to the user. */
  name: string
  rule: KeyRule
  /** A free, read-only request that tells whether the key is accepted. `{key}` in a header value is replaced by the key. */
  test: { url: string; headers: Record<string, string> }
}

export type KeyTestResult =
  | { status: 'valid' }
  | { status: 'invalid'; message: string }
  /** Could not reach the provider (offline, blocked, CORS): the key may still be fine, so callers let the user continue. */
  | { status: 'unverified'; message: string }

/** Pasted keys often carry stray whitespace, newlines or wrapping quotes: strip them before anything else looks at the value. */
export function cleanApiKey(raw: string): string {
  return raw.trim().replace(/^["'`]+|["'`]+$/g, '').trim()
}

/**
 * Offline check for the mistakes a first-timer makes: pasting nothing, a key for another provider, or a sentence. Null when the key
 * looks plausible (not the same as valid: see testApiKey), otherwise a message for the user.
 */
export function checkApiKeyFormat(provider: Pick<KeyProvider, 'rule'>, key: string): string | null {
  const { rule } = provider
  if (key === '') return t('nothingPasted')
  if (/\s/.test(key)) return t('hasSpaces')
  const rejected = rule.rejects?.find((r) => key.startsWith(r.prefix))
  if (rejected || !key.startsWith(rule.prefix)) return rejected?.message ?? rule.wrongMessage
  if (key.length < 20) return t('tooShort')
  return null
}

/** Asks the provider a free, read-only question to find out whether the key is accepted. Never throws. */
export async function testApiKey(provider: Pick<KeyProvider, 'name' | 'test'>, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyTestResult> {
  const headers = Object.fromEntries(Object.entries(provider.test.headers).map(([k, v]) => [k, v.replace('{key}', key)]))
  const { name } = provider
  let response: Response
  try {
    response = await fetchImpl(provider.test.url, { method: 'GET', headers, signal: AbortSignal.timeout(10_000) })
  } catch {
    return {
      status: 'unverified',
      message: t('unreachable', { name }),
    }
  }
  if (response.ok) return { status: 'valid' }
  if (response.status === 401 || response.status === 403) {
    return { status: 'invalid', message: t('refused', { name }) }
  }
  return {
    status: 'unverified',
    message: t('unexpected', { name, status: String(response.status) }),
  }
}

/** Which setting holds the credential each backend needs. A backend not listed needs none (a local one). */
export type CredentialFields = Record<string, 'apiKey' | 'authToken'>

/** True when the config has what its chosen backend needs to reach a model. */
export function hasCredentials(config: { llmBackend: string; apiKey?: string; authToken?: string }, fields: CredentialFields): boolean {
  const field = fields[config.llmBackend]
  return field === undefined ? true : Boolean(config[field]?.trim())
}

/** The hosted trial has no model of its own: a build marked by the env flag (the string 'true') makes a visitor bring a key. Read on each call so tests can stub the env. */
export function requiresOwnKey(env: Record<string, unknown>, flag: string): boolean {
  return env[flag] === 'true'
}

/** Should the UI steer this visitor to add a key before they can chat? Only a build that requires one, outside the desktop app, without credentials. */
export function isKeyMissing(required: boolean, isDesktop: boolean, hasKey: boolean): boolean {
  return required && !isDesktop && !hasKey
}
