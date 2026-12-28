// The browser's side of "Connect with OpenRouter" (the flow itself is the shared `openrouter_connect` part): where the request waits while
// the person is away, leaving the page, and reading the answer once when they are back.
import { isTauri } from '@tauri-apps/api/core'
import { exchangeOpenRouterCode, readOpenRouterReturn, startOpenRouterConnect, type OpenRouterPending, type OpenRouterReturn } from '@buildaharness/runtime'

const PENDING_KEY = 'aielia.openrouter-connect'
/** What OpenRouter's page suggests as the new key's limit, in US dollars. The person can change it there. */
export const SUGGESTED_LIMIT_USD = 5

/**
 * Only the hosted and self-hosted web pages: OpenRouter sends people back to an https address (or localhost), which the desktop app's
 * window does not have, and the challenge needs a secure context.
 */
export function canConnectOpenRouter(): boolean {
  const { protocol, hostname } = window.location
  return !isTauri() && (protocol === 'https:' || hostname === 'localhost') && crypto.subtle !== undefined
}

const callbackUrl = (): string => window.location.origin + window.location.pathname

function readPending(): OpenRouterPending | undefined {
  try {
    const found = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as OpenRouterPending | null
    return found && typeof found.verifier === 'string' && typeof found.state === 'string' ? found : undefined
  } catch {
    return undefined
  }
}

function dropPending(): void {
  try { sessionStorage.removeItem(PENDING_KEY) } catch { /* nothing was kept */ }
}

/** Leaves for OpenRouter. Throws, in words for the person, when the request cannot be kept for their return. */
export async function beginOpenRouterConnect(go: (url: string) => void = (url) => window.location.assign(url)): Promise<void> {
  const { url, pending } = await startOpenRouterConnect({ callbackUrl: callbackUrl(), limitUsd: SUGGESTED_LIMIT_USD, keyLabel: 'Aielia' })
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))
  } catch {
    throw new Error('This browser is not letting the page remember the request. Allow site storage (cookies and site data), or paste a key instead.')
  }
  go(url)
}

let arrived: OpenRouterReturn | undefined

/** What this page load brought back from OpenRouter. Read once; the code is out of the address bar before this returns. */
export function takeOpenRouterReturn(): OpenRouterReturn {
  if (arrived) return arrived
  if (!canConnectOpenRouter()) return (arrived = { kind: 'none' })
  const { pathname, search, hash } = window.location
  const pending = readPending()
  const { result, query } = readOpenRouterReturn({ callbackUrl: callbackUrl(), query: search }, pending)
  if (query !== search) window.history.replaceState(window.history.state, '', pathname + query + hash)
  if (result.kind !== 'none') dropPending()
  return (arrived = result)
}

/** The page came back as it was left (the browser's Back): true when a request was waiting, which is now over. */
export function abandonOpenRouterRequest(): boolean {
  const waiting = readPending()?.callbackUrl === callbackUrl()
  if (waiting) dropPending()
  return waiting
}

let exchange: Promise<string> | undefined
/** A code works once, so it is exchanged and kept once, however often the screen is drawn. */
export function finishOpenRouterConnect(code: string, verifier: string, keep: (key: string) => unknown): Promise<string> {
  exchange ??= exchangeOpenRouterCode(code, verifier).then(async (key) => {
    await keep(key)
    return key
  })
  return exchange
}

/** Test seam: forget what this page load has already read. */
export function resetOpenRouterSession(): void {
  arrived = undefined
  exchange = undefined
}
