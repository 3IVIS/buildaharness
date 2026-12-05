import { createErrorClassifier, type ErrorClassification } from '@buildaharness/runtime'
import type { AssistantConfig } from './config.js'

export type { ErrorClassification }

// The patterns are the shared `error_classes` part. What stays here is Aielia's wording (its proxy token, its `claude` command) and which
// of its backends use the person's own API key. A FlowExecutionError means "the proxy's token is wrong" only when llmBackend is 'proxy';
// for a direct backend the person's own apiKey is wrong, and telling them to check ASSISTANT_PROXY_TOKEN sends them the wrong way.
const classify = createErrorClassifier({
  directApiBackends: ['anthropic', 'openai', 'openrouter', 'deepseek'],
  missingCommand: "Couldn't find the Claude CLI. Check that `claude` is on your PATH, or set CLAUDE_PATH.",
  proxyRejected: 'The LLM proxy rejected the request — check ASSISTANT_PROXY_TOKEN.',
  proxyUnavailable: 'The LLM proxy is temporarily unavailable. Try again in a moment.',
  proxyError: 'The LLM proxy returned an error. Try again in a moment.',
  proxyUnreachable: "Couldn't reach the LLM proxy. Check it's running and try again.",
})

/**
 * Maps a thrown turn error to user-facing copy and whether retrying is worth offering. Defaults to a generic, still-retryable message for
 * anything unrecognized. `backend` (the caller's current `config.llmBackend`) disambiguates errors whose shape is identical across backends
 * but whose cause and remedy differ; omit it only when no backend context exists (e.g. classifying a local file-write error).
 */
export function classifyError(err: unknown, backend?: AssistantConfig['llmBackend']): ErrorClassification {
  return classify(err, backend)
}
