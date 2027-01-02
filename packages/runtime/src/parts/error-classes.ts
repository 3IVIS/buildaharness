// What a thrown turn error means to a person: the words to show and whether trying again is worth offering. Patterns are ordered most
// specific first and the first match wins. The app says which backends are direct API backends (their own key) and gives the wording that
// names its proxy and its missing command; the shapes of the errors (a spawn failure, a runtime FlowExecutionError, a failed fetch) are here.

import { messages } from '../i18n'
import { CLAUDE_TOO_OLD } from './claude-cli-protocol'

const english = {
  storageFull: 'This browser\'s storage for this page is full, so it could not be saved. Delete some chats or free up disk space, then try again.',
  keyRejected: 'The {backend} API rejected the request — check your apiKey.',
  noCreditDirect: 'Your {backend} account has no credit left, or the key\'s spending limit is reached. Add credit at the provider, then try again.',
  noCredit: 'The model service account has no credit left, or the key\'s spending limit is reached. Add credit at the provider, then try again.',
  busyDirect: 'The {backend} API is busy or you have reached its rate limit. Wait a moment and try again.',
  busy: 'The model service is busy or you have reached its rate limit. Wait a moment and try again.',
  unavailableDirect: 'The {backend} API is temporarily unavailable. Try again in a moment.',
  errorDirect: 'The {backend} API returned an error. Try again in a moment.',
  unreachableDirect: 'Couldn\'t reach the {backend} API. Check your network and try again.',
  unreadable: 'The reply from the model could not be read. Try again in a moment.',
  wentWrong: 'Something went wrong{detail}. Try again in a moment.',
}
const t = messages('runtime.errors', english)

export interface ErrorClassification {
  message: string
  retryable: boolean
}

export interface ErrorClassifierOptions {
  /** Backends where the person's own API key is used, so a 401 or 403 is a wrong key, not a wrong proxy token. */
  directApiBackends: readonly string[]
  /** The words of a failure to start the command that talks to the model (a spawn ENOENT). */
  missingCommand: string
  /** The words when the proxy answers 401 or 403. */
  proxyRejected: string
  /** The words when the service says it is busy (429 or 529). Left out, those are told apart like any other status. */
  busy?: string
  /** The words when the proxy answers 5xx. */
  proxyUnavailable: string
  /** The words when the proxy answers another error. */
  proxyError: string
  /** The words when the proxy cannot be reached at all. */
  proxyUnreachable: string
  /** The words when a direct backend refuses the person's key. Default: check your apiKey. */
  directRejected?: (backend: string) => string
}

/** True when the failure is one that a different connection or key would fix: the key or token was refused, or nothing answered at the address. */
export function needsConnection(err: unknown): boolean {
  const status = (err as { cause?: { status?: number } } | null)?.cause?.status
  if (status === 401 || status === 403) return true
  return messageIncludes(err, 'fetch failed') || messageIncludes(err, 'failed to fetch') || messageIncludes(err, 'networkerror')
}

/** The longest underlying message folded into the generic fallback; a failed command's stderr is unbounded. */
export const MAX_FALLBACK_DETAIL_CHARS = 300

export type ErrorClassifier = (err: unknown, backend?: string) => ErrorClassification

const hasCode = (err: unknown, code: string): boolean => typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code

// A filesystem ENOENT (open/stat/scandir on a memory or checkpoint file) carries a non-spawn `syscall` and is not a missing command.
const isNonSpawnSyscall = (err: unknown): boolean => {
  const syscall = (err as { syscall?: unknown }).syscall
  return typeof syscall === 'string' && !syscall.startsWith('spawn')
}

const hasName = (err: unknown, name: string): boolean => err instanceof Error && err.name === name

const messageIncludes = (err: unknown, needle: string): boolean => err instanceof Error && err.message.toLowerCase().includes(needle)

function fallbackDetail(err: unknown): string {
  if (!(err instanceof Error) || !err.message) return ''
  const detail = err.message.length > MAX_FALLBACK_DETAIL_CHARS ? `${err.message.slice(0, MAX_FALLBACK_DETAIL_CHARS)}…` : err.message
  return ` (${detail})`
}

/**
 * A classifier for one app. Anything not recognised is a retryable "Something went wrong" with the underlying message (cut) folded in, so
 * the one piece of information that might explain a failure is not hidden. `backend` tells apart errors whose shape is the same on every
 * backend but whose remedy is not; omit it where no backend context exists (a local file-write error).
 */
export function createErrorClassifier(options: ErrorClassifierOptions): ErrorClassifier {
  const isDirect = (backend: string | undefined): boolean => backend !== undefined && options.directApiBackends.includes(backend)
  return (err, backend) => {
    // The person said no to a confirmation the host asked: not a failure, so their host's words are shown as they are.
    if (hasName(err, 'DeclinedByUserError')) return { message: (err as Error).message, retryable: (err as { retryable?: boolean }).retryable === true }
    // The host refused to send (no saved key, a keychain that would not open, an address it may not reach): its words name the cause.
    if (err instanceof Error && err.message.startsWith('The request was not sent:')) return { message: err.message, retryable: true }
    // Browser storage out of room (Dexie reports it in the message of a wrapping error): the parser's "something went wrong" says nothing about what to do.
    if (hasName(err, 'QuotaExceededError') || messageIncludes(err, 'quotaexceedederror')) {
      return { message: t('storageFull'), retryable: true }
    }
    if (hasCode(err, 'ENOENT') && !isNonSpawnSyscall(err)) return { message: options.missingCommand, retryable: false }
    // A `claude` too old to run safely: its own words say what to do, and trying again cannot help.
    if (err instanceof Error && err.message === CLAUDE_TOO_OLD) return { message: err.message, retryable: false }
    // An answer that is not what a model service sends (a wrong address, a sign-in page of the network): the parser's words say nothing to a person.
    if (hasName(err, 'FlowExecutionError') && (err as { cause?: { unreadable?: boolean } }).cause?.unreadable) return { message: (err as Error).message, retryable: true }
    if (hasName(err, 'FlowExecutionError') && typeof (err as { cause?: unknown }).cause === 'object') {
      const status = (err as { cause?: { status?: number } }).cause?.status
      const direct = isDirect(backend)
      // Trying again is worth offering: it succeeds once the key or token has been put right.
      if (status === 401 || status === 403) {
        return { message: direct ? (options.directRejected?.(backend!) ?? t('keyRejected', { backend: backend! })) : options.proxyRejected, retryable: true }
      }
      if (status === 402) {
        return { message: direct ? t('noCreditDirect', { backend: backend! }) : t('noCredit'), retryable: true }
      }
      if (status === 429) {
        return { message: direct ? t('busyDirect', { backend: backend! }) : (options.busy ?? t('busy')), retryable: true }
      }
      if (options.busy && status === 529) return { message: options.busy, retryable: true }
      if (typeof status === 'number' && status >= 500) {
        return direct ? { message: t('unavailableDirect', { backend: backend! }), retryable: true } : { message: options.proxyUnavailable, retryable: true }
      }
      // A refusal (a wrong model name, no credit left) is explained only by the service's own words; "try again" alone would send the person round in circles.
      const said = /The service said: [\s\S]*$/.exec((err as Error).message)?.[0]
      const general = direct ? t('errorDirect', { backend: backend! }) : options.proxyError
      return { message: said ? `${general} ${said}` : general, retryable: true }
    }
    // Node's undici and a browser's fetch both throw a generic TypeError when the host is not reachable at all.
    if (messageIncludes(err, 'fetch failed') || messageIncludes(err, 'failed to fetch') || messageIncludes(err, 'networkerror')) {
      return isDirect(backend) ? { message: t('unreachableDirect', { backend: backend! }), retryable: true } : { message: options.proxyUnreachable, retryable: true }
    }
    // A reply that is not the JSON it should be (empty, cut short, an error page): the parser's words mean nothing to a person.
    if (hasName(err, 'SyntaxError')) return { message: t('unreadable'), retryable: true }
    return { message: t('wentWrong', { detail: fallbackDetail(err) }), retryable: true }
  }
}
