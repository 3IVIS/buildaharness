/**
 * A model failure in words a person can act on. It reads the failure's structure only (the HTTP status the client attaches as
 * `cause.status`, and the TypeError a browser throws when a request never got an answer); it does not read the wording of any message.
 * Anything it does not recognise is shown as it came, after a plain lead-in, so nothing is hidden.
 */
export function explainModelFailure(e: unknown): string {
  const original = e instanceof Error ? e.message : String(e)
  const status = (e as { cause?: { status?: unknown } } | null)?.cause?.status
  if (typeof status === 'number') {
    if (status === 401 || status === 403) return 'The provider did not accept the key. Check that it is the right key for the provider you chose, then enter it again. Nothing was spent.'
    if (status === 429) return 'The provider says there have been too many requests, or the account is out of credit. Wait a minute and try again, or check the account with the provider.'
    if (status >= 500) return `The provider had a problem on its side (status ${status}). Try again in a few minutes. Nothing you entered was lost.`
    if (status === 400 || status === 404) return `The provider refused the request (status ${status}): ${original}. If this names a model, choose another provider or model.`
  }
  if (e instanceof TypeError) return 'The provider could not be reached from this browser: there may be no network connection, or a blocker or a company network is stopping the request. Nothing was sent that was not yours to send.'
  return `The model could not be used: ${original}`
}
