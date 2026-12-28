import { CHAT_KEY } from '../shared-ui/chat-key'
import { safeStorage } from '../shared-ui/safe-storage'
import { setupPutOff } from './setup-put-off'

/** The build values that mean a model is already set up, so the chat (not the setup) is what opens. */
const BUILD_CONNECTION = ['VITE_ASSISTANT_LLM_BACKEND', 'VITE_ASSISTANT_API_KEY', 'VITE_ASSISTANT_AUTH_TOKEN', 'VITE_ASSISTANT_PROXY_URL']
/** The saved fields that mean the same. Write's connection counts: the chat copies it on its first start. */
const SAVED_CONNECTION = ['llmBackend', 'apiKey', 'authToken', 'proxyUrl']
const RECORDS = [CHAT_KEY, 'aielia-write.connection']

/**
 * Whether the loading screen may offer the message box: only where the chat is what comes next. A locked key store asks for its
 * passphrase first, and a first visit with nothing set up opens the setup. Where this guesses wrong, the typed text is still kept.
 */
export function chatComesNext(env: Readonly<Record<string, unknown>>): boolean {
  if (safeStorage.getItem('aielia.key-lock') !== null) return false
  if (BUILD_CONNECTION.some((name) => env[name]) || setupPutOff()) return true
  return RECORDS.some((key) => {
    try {
      const saved = JSON.parse(safeStorage.getItem(key) ?? '{}') as Record<string, unknown>
      return SAVED_CONNECTION.some((field) => saved[field])
    } catch {
      return false
    }
  })
}
