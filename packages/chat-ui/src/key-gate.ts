import type { AssistantConfig } from '@buildaharness/aielia'
import { hasCredentials, isKeyMissing as keyMissing, requiresOwnKey as requiresKey, type CredentialFields } from '@buildaharness/runtime'

/** The slice of AssistantConfig that decides whether a model is reachable; a full config satisfies it. */
export interface ModelCredentials {
  llmBackend: AssistantConfig['llmBackend']
  apiKey?: string
  authToken?: string
}

/**
 * The hosted browser trial (myaielia.com/chat) has no model of its own: a visitor has to bring an
 * API key. The deploy workflow marks that build with VITE_ASSISTANT_REQUIRE_KEY=true; every other
 * build (dev, self-hosted proxy, desktop) leaves it unset and behaves exactly as before.
 *
 * Read from the env object on each call rather than at module load, so tests can stub it.
 */
export function requiresOwnKey(env: ImportMetaEnv): boolean {
  return requiresKey(env as unknown as Record<string, unknown>, 'VITE_ASSISTANT_REQUIRE_KEY')
}

// claude-cli is a desktop-only backend and is not listed: it needs no key from the user.
const CREDENTIAL_FIELDS: CredentialFields = { anthropic: 'apiKey', openai: 'apiKey', openrouter: 'apiKey', deepseek: 'apiKey', proxy: 'authToken' }

/** True when the resolved config has what its chosen backend needs to reach a model. */
export function hasModelCredentials(config: ModelCredentials): boolean {
  return hasCredentials(config, CREDENTIAL_FIELDS)
}

/** The one question the UI asks: should it steer this visitor to add a key before they can chat? */
export function isKeyMissing(required: boolean, isDesktop: boolean, config: ModelCredentials): boolean {
  return keyMissing(required, isDesktop, hasModelCredentials(config))
}
