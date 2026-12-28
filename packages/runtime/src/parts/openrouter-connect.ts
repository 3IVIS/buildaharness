/**
 * "Connect with OpenRouter": their OAuth PKCE flow, which gives an app a key of the person's own account without it being copied by hand.
 * https://openrouter.ai/docs/guides/overview/auth/oauth
 *
 * This part makes the address to send the person to, judges what they come back with, and exchanges the code for the key. Where the pending
 * request waits (`sessionStorage`, say), leaving the page and storing the key are the app's.
 */
export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth'
export const OPENROUTER_KEY_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys'

/** Marks a `state` as one of ours, so a return that this tab did not start is recognised and not just left in the address. */
const STATE_PREFIX = 'orc.'
/** A request older than this with nothing to show for it is forgotten without a word. OpenRouter's codes last 10 minutes. */
const PENDING_FOR_MS = 60 * 60_000

export interface OpenRouterPending {
  verifier: string
  state: string
  callbackUrl: string
  startedAt: number
}

export interface OpenRouterStartOptions {
  /** Where OpenRouter sends the person back: https, or http on localhost. */
  callbackUrl: string
  /** Prefills the new key's credit limit, in US dollars. The person can change it there. */
  limitUsd?: number
  /** Prefills the new key's name. */
  keyLabel?: string
  now?: number
}

export type OpenRouterFailure = 'cancelled' | 'refused' | 'mismatch' | 'unstarted'

export type OpenRouterReturn =
  | { kind: 'none' }
  | { kind: 'code'; code: string; verifier: string }
  | { kind: 'failed'; reason: OpenRouterFailure; message: string }

const FAILURE_MESSAGES: Record<OpenRouterFailure, string> = {
  cancelled: 'You came back from OpenRouter without connecting. Nothing was changed.',
  refused: 'OpenRouter did not allow the connection. Nothing was changed.',
  mismatch: 'The answer from OpenRouter did not match the request made here, so it was not used. Nothing was changed.',
  unstarted: 'This tab has no record of asking OpenRouter for a key, so the answer was not used. Start again from here.',
}

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const random = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)))

const sha256 = async (text: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

export async function startOpenRouterConnect(options: OpenRouterStartOptions): Promise<{ url: string; pending: OpenRouterPending }> {
  const { callbackUrl, limitUsd, keyLabel, now = Date.now() } = options
  const verifier = random()
  const state = STATE_PREFIX + random()
  const url = new URL(OPENROUTER_AUTH_URL)
  url.searchParams.set('callback_url', callbackUrl)
  url.searchParams.set('code_challenge', base64url(await sha256(verifier)))
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', state)
  if (limitUsd !== undefined) url.searchParams.set('limit', String(limitUsd))
  if (keyLabel) url.searchParams.set('key_label', keyLabel)
  return { url: url.toString(), pending: { verifier, state, callbackUrl, startedAt: now } }
}

/**
 * What a page's address says on arrival, given the request this tab is waiting on. `query` is what is left of the query once the answer is
 * taken out ('' or '?…'): put it in the address bar at once. Anything but `none` ends the pending request, so drop it then.
 */
export function readOpenRouterReturn(
  page: { callbackUrl: string; query: string },
  pending: OpenRouterPending | undefined,
  now = Date.now(),
): { result: OpenRouterReturn; query: string } {
  const params = new URLSearchParams(page.query)
  const code = params.get('code')
  const state = params.get('state')
  const refused = params.get('error')
  const failed = (reason: OpenRouterFailure): OpenRouterReturn => ({ kind: 'failed', reason, message: FAILURE_MESSAGES[reason] })
  const cleaned = (): string => {
    for (const name of ['code', 'state', 'error', 'error_description']) params.delete(name)
    const rest = params.toString()
    return rest ? `?${rest}` : ''
  }
  const mine = pending?.callbackUrl === page.callbackUrl ? pending : undefined
  if (!mine) {
    // A `code` on a page that asked for none belongs to someone else, unless it carries our mark.
    return state?.startsWith(STATE_PREFIX) ? { result: failed('unstarted'), query: cleaned() } : { result: { kind: 'none' }, query: page.query }
  }
  if (code !== null) return { result: state === mine.state && code ? { kind: 'code', code, verifier: mine.verifier } : failed('mismatch'), query: cleaned() }
  if (refused !== null) return { result: failed('refused'), query: cleaned() }
  return { result: now - mine.startedAt > PENDING_FOR_MS ? { kind: 'none' } : failed('cancelled'), query: page.query }
}

export interface OpenRouterExchangeOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

/** The key for a code. Throws an `Error` whose message is written for the person. */
export async function exchangeOpenRouterCode(code: string, verifier: string, options: OpenRouterExchangeOptions = {}): Promise<string> {
  const { fetchImpl = fetch, timeoutMs = 30_000 } = options
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), timeoutMs)
  let response: Response
  let body: unknown
  try {
    response = await fetchImpl(OPENROUTER_KEY_EXCHANGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
      signal: stop.signal,
    })
    body = await response.json().catch(() => undefined)
  } catch {
    throw new Error('OpenRouter could not be reached to fetch your key. Check your connection and connect again.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 403) throw new Error('OpenRouter did not accept the request. It may have taken too long (a request lasts 10 minutes). Connect again.')
  if (!response.ok) throw new Error(`OpenRouter could not give a key (error ${response.status}). Connect again in a moment, or paste a key instead.`)
  const key = (body as { key?: unknown } | undefined)?.key
  if (typeof key !== 'string' || !key.trim()) throw new Error('OpenRouter answered without a key. Connect again, or paste a key instead.')
  return key.trim()
}

/** The page where the key's owner sees and changes its limit (OpenRouter's documented deep link: the key's SHA-256, never the key). */
export async function openRouterKeyPageUrl(key: string): Promise<string> {
  return `https://openrouter.ai/keys/${Array.from(await sha256(key), (b) => b.toString(16).padStart(2, '0')).join('')}`
}
