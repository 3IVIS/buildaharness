import { createErrorClassifier, needsConnection, type ErrorClassification } from '@buildaharness/runtime'
import type { AssistantConfig } from './config.js'

export type { ErrorClassification }

// The patterns are the shared `error_classes` part. What stays here is Aielia's wording (where its token and key are set, its `claude` command)
// and which of its backends use the person's own API key. A FlowExecutionError means "the proxy's token is wrong" only when llmBackend is
// 'proxy'; for a direct backend the person's own apiKey is wrong, and pointing them at the proxy token sends them the wrong way.
/** Where the person changes their key or token: the apps have a Settings screen, the terminal app its environment variables and /config. */
export type ErrorSurface = 'app' | 'terminal'

const classifierFor = (surface: ErrorSurface) => createErrorClassifier({
  directApiBackends: ['anthropic', 'openai', 'openrouter', 'deepseek', 'local'],
  missingCommand: "Couldn't find the Claude CLI. Check that `claude` is on your PATH, or set CLAUDE_PATH.",
  proxyRejected: surface === 'app' ? 'The model service did not accept your access token. Check it in Settings.' : 'The model service did not accept your access token. Check ASSISTANT_PROXY_TOKEN, or set it with /config.',
  directRejected: (backend) => `The ${backend} API did not accept your key. ${surface === 'app' ? 'Check it in Settings.' : 'Check ASSISTANT_API_KEY, or set it with /config.'}`,
  proxyBusy: 'The model service is busy or you have reached its rate limit. Wait a moment and try again.',
  proxyUnavailable: 'The LLM proxy is temporarily unavailable. Try again in a moment.',
  proxyError: 'The LLM proxy returned an error. Try again in a moment.',
  proxyUnreachable: "Couldn't reach the LLM proxy. Check it's running and try again.",
})

const classifiers = { app: classifierFor('app'), terminal: classifierFor('terminal') }

/**
 * Maps a thrown turn error to user-facing copy and whether retrying is worth offering. Defaults to a generic, still-retryable message for
 * anything unrecognized. `backend` (the caller's current `config.llmBackend`) disambiguates errors whose shape is identical across backends
 * but whose cause and remedy differ; omit it only when no backend context exists (e.g. classifying a local file-write error).
 */
export function classifyError(err: unknown, backend?: AssistantConfig['llmBackend'], surface: ErrorSurface = 'app'): ErrorClassification {
  // A server of the person's own: the remedy is to start it or correct its address, not to check a network or a key.
  if (backend === 'local' && needsConnection(err)) {
    return { message: `Couldn't reach your model server. Check that it is running and that its address is right${surface === 'app' ? ' in Settings' : ' (localUrl)'}.`, retryable: true }
  }
  return classifiers[surface](err, backend)
}
