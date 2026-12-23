// What a failed model call means to someone reading their mail, with what to do about it. The patterns are the shared `error_classes` part; this file
// is the mail screens' wording (they have a Settings screen, not environment variables). No `node:*`, no DOM.
import { createErrorClassifier } from '../parts/error-classes'

const classify = createErrorClassifier({
  directApiBackends: [],
  missingCommand: 'The command that talks to the AI was not found. Check the connection in Settings.',
  proxyRejected: 'The AI service did not accept your key or access token. Check it in Settings, under the AI connection, then try again.',
  busy: 'The AI service is busy. Wait a minute, then try again.',
  proxyUnavailable: 'The AI service is busy or not working right now. Wait a minute, then try again.',
  proxyError: 'The AI service refused the request. Check the model and connection in Settings, then try again.',
  proxyUnreachable: 'The AI service could not be reached. Check your internet connection (and your proxy, if you use one), then try again.',
})

/** The plain sentence for an error from a model call, or undefined when it is not a failed call (a stop, a spending cap: their own words stand). */
export function plainModelFailure(err: unknown): string | undefined {
  const call = err instanceof Error && (err.name === 'FlowExecutionError' && typeof (err as { cause?: { status?: unknown } }).cause?.status === 'number' || /fetch failed|failed to fetch|networkerror/i.test(err.message))
  return call ? classify(err).message : undefined
}
