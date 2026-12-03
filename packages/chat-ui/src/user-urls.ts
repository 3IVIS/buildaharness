/**
 * URLs the user typed themselves. In `webBackend: 'proxy'` mode only these (plus URLs the proxy
 * returned from /web/search) may be turned into a fetch capability via /web/grant: the proxy's
 * signed-tag scheme exists so the model cannot fetch a URL it invented or lifted from untrusted
 * page text, and granting every URL the model asks for would void it. The registry is the shared
 * `user_urls` part; this module is the one instance of this tab.
 */
import { createUserUrlRegistry } from '@buildaharness/runtime'

const registry = createUserUrlRegistry()

/** Records every http(s) URL found in a message the user typed. */
export function rememberUserUrls(text: string): void {
  registry.remember(text)
}

export function isUserAuthoredUrl(url: string): boolean {
  return registry.has(url)
}

/** Test-only. */
export function resetUserUrls(): void {
  registry.clear()
}
