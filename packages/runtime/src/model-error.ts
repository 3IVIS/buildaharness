// What a refused or failed model request says, the same words from every client, so every app that shows a thrown error tells the person what
// to do. The provider's own text follows when it gave one (it can name a quota, a credit balance or a retired key).
/** In the words for a rate limit. Nothing is wrong with the key or the model then, so no advice to check them follows. */
export const RATE_LIMITED_MARK = '(HTTP 429)'

export function modelHttpErrorMessage(status: number, detail?: string): string {
  const said = detail && detail !== `HTTP ${status}` ? ` The service said: ${detail.length > 200 ? `${detail.slice(0, 200)}…` : detail}` : ''
  if (status === 401 || status === 403) return `The model service did not accept your key or token (HTTP ${status}). Check it in Settings.${said}`
  if (status === 402) return `The model service says there is no credit left, or the key's spending limit is reached (HTTP 402). Add credit at the provider, then try again.${said}`
  if (status === 429) return `The model service is busy or you have reached its rate limit ${RATE_LIMITED_MARK}. Wait a moment and try again.${said}`
  if (status >= 500) return `The model service is having trouble (HTTP ${status}). Try again in a moment.${said}`
  return `The model service refused the request (HTTP ${status}).${said}`
}
