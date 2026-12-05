/**
 * Part: what to try after a model call failed, chosen by the backend and never by the wording of the error. A backend that has no key or model
 * to check (it fails when the person is not signed in) gets the sign-in hint; every other backend gets the check-your-key hint. The words are
 * the app's, passed in.
 */

export interface FailureHints {
  /** For every backend but the signed-in one: check the key and the model. */
  check: string
  /** For the backend that fails when the person is not signed in. */
  signIn: string
}

/** The hint for a failed call; `signInBackend` is the name of the backend that needs a sign-in (default `claude-cli`). */
export function failureHint(backend: string | undefined, hints: FailureHints, signInBackend = 'claude-cli'): string {
  return backend === signInBackend ? hints.signIn : hints.check
}
