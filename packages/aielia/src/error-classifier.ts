import { createErrorClassifier, needsConnection, SpendCapReachedError, type ErrorClassification } from '@buildaharness/runtime'
import { messages } from '@buildaharness/runtime/i18n'
import type { AssistantConfig } from './config.js'

export type { ErrorClassification }

// The patterns are the shared `error_classes` part. What stays here is Aielia's wording (where its token and key are set, its `claude` command)
// and which of its backends use the person's own API key. A FlowExecutionError means "the proxy's token is wrong" only when llmBackend is
// 'proxy'; for a direct backend the person's own apiKey is wrong, and pointing them at the proxy token sends them the wrong way.
/** Where the person changes their key or token: the apps have a Settings screen, the terminal app its environment variables and /config. */
export type ErrorSurface = 'app' | 'terminal'

const english = {
  checkSettings: 'Check it in Settings',
  missingCommand: 'Couldn\'t find the Claude CLI. Check that `claude` is on your PATH, or set CLAUDE_PATH.',
  tokenRefused: 'The model service did not accept your access token.',
  checkToken: 'Check ASSISTANT_PROXY_TOKEN, or set it with /config.',
  keyRefused: 'The {backend} API did not accept your key.',
  checkKey: 'Check ASSISTANT_API_KEY, or set it with /config.',
  busy: 'The model service is busy or you have reached its rate limit. Wait a moment and try again.',
  proxyUnavailable: 'The LLM proxy is temporarily unavailable. Try again in a moment.',
  proxyError: 'The LLM proxy returned an error. Try again in a moment.',
  proxyUnreachable: 'Couldn\'t reach the LLM proxy. Check it\'s running and try again.',
  serverApp: 'Couldn\'t reach your model server. Check that it is running and that its address is right in Settings.',
  serverTerminal: 'Couldn\'t reach your model server. Check that it is running and that its address is right (localUrl).',
  notRead: 'Aielia could not read your message, so nothing was changed. {why}',
  noAnswerBecause: 'The model did not answer: {why}.',
  noAnswer: 'The model did not answer (it may be busy or unreachable). If it keeps happening, check your key in Settings.',
}
const t = messages('aielia.errors', english)

/** Whether a classified message already says where to fix it, so that a chat does not add its own advice after it. */
// Looked for anywhere: the service's own words may be added after it. The advice is its own message, put after the sentence, so this
// holds in every language.
export const saysWhereToFix = (message: string): boolean => message.includes(t('checkSettings'))

// Made when an error is classified, in the language then in use.
const classifierFor = (surface: ErrorSurface) => createErrorClassifier({
  directApiBackends: ['anthropic', 'openai', 'openrouter', 'deepseek', 'local'],
  missingCommand: t('missingCommand'),
  proxyRejected: `${t('tokenRefused')} ${surface === 'app' ? `${t('checkSettings')}.` : t('checkToken')}`,
  directRejected: (backend) => `${t('keyRefused', { backend })} ${surface === 'app' ? `${t('checkSettings')}.` : t('checkKey')}`,
  busy: t('busy'),
  proxyUnavailable: t('proxyUnavailable'),
  proxyError: t('proxyError'),
  proxyUnreachable: t('proxyUnreachable'),
})

/**
 * Maps a thrown turn error to user-facing copy and whether retrying is worth offering. Defaults to a generic, still-retryable message for
 * anything unrecognized. `backend` (the caller's current `config.llmBackend`) disambiguates errors whose shape is identical across backends
 * but whose cause and remedy differ; omit it only when no backend context exists (e.g. classifying a local file-write error).
 */
export function classifyError(err: unknown, backend?: AssistantConfig['llmBackend'], surface: ErrorSurface = 'app'): ErrorClassification {
  // A server of the person's own: the remedy is to start it or correct its address, not to check a network or a key.
  if (backend === 'local' && needsConnection(err)) {
    return { message: surface === 'app' ? t('serverApp') : t('serverTerminal'), retryable: true }
  }
  return classifierFor(surface)(err, backend)
}

/**
 * What a chat says when its reading of the message failed, so nothing was done. A refused key or token, or a service that cannot be
 * reached, is named as such; otherwise it says the model did not answer, with the error's own words where they could help.
 */
export function unreadMessage(error: unknown, backend?: AssistantConfig['llmBackend']): string {
  // The spending cap stopped the call: the model was never asked, and the error says what to do.
  if (error instanceof SpendCapReachedError) return t('notRead', { why: error.message })
  if (error instanceof Error && error.name === 'DeclinedByUserError') return t('notRead', { why: error.message })
  const named = error instanceof Error && (error.name === 'FlowExecutionError' || needsConnection(error))
  // an answer that could not be parsed says nothing to a person; any other error's own words may
  const own = error instanceof Error && error.name !== 'SyntaxError' ? error.message.slice(0, 300).replace(/[\s.]+$/, '') : ''
  const why = named
    ? classifyError(error, backend).message
    : own ? t('noAnswerBecause', { why: own }) : t('noAnswer')
  return t('notRead', { why })
}
