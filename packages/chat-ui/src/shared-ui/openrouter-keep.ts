// Keeping the key that "Connect with OpenRouter" fetched: each page writes it through the same store as a pasted key, so the passphrase
// lock and "forget" apply to it unchanged.
import { BrowserConfigStore } from '../browser-config-store'
import type { Connection } from './connection'

const NOT_KEPT = 'This browser would not store the key: its storage is blocked or full. Allow site storage (cookies and site data) or free some space, then connect again.'

/** For a page with its own connection: the provider and key change, the rest of the connection stays. */
export function keepOpenRouterKey(load: () => Connection | undefined, save: (c: Connection) => unknown) {
  return (apiKey: string): void => {
    const { modelUrl: _proxy, ...rest } = load() ?? {}
    if (save({ ...rest, provider: 'openrouter', apiKey }) === false) throw new Error(NOT_KEPT)
  }
}

/** For the chat page, in its saved settings. A model named for another provider is dropped. */
export async function keepOpenRouterKeyForChat(apiKey: string): Promise<void> {
  const store = new BrowserConfigStore()
  const before = await store.load()
  await store.save({ llmBackend: 'openrouter', apiKey, ...(before.llmBackend !== 'openrouter' && { model: undefined }) })
  if (store.consumeSaveProblem()) throw new Error(NOT_KEPT)
}
