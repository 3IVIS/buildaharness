import { createModelClient, type ILLMClient } from '@buildaharness/runtime'
import type { AssistantConfig } from './config.js'

export interface LlmClientFactoryOptions {
  /** Passed to every HTTP client. The desktop app supplies Tauri's fetch, because its webview CSP blocks the global one. */
  fetchImpl?: typeof fetch
  /**
   * Builds the surface's own claude-cli client (the CLI's file/shell/web/action tools, desktop's Tauri bridge).
   * Return undefined where `claude -p` cannot run (a plain browser tab) and the factory falls back to the proxy.
   */
  claudeCli: () => ILLMClient | undefined
}

/** The client for the configured backend: the runtime's switch, fed from the assistant's config. */
export function createLlmClient(config: AssistantConfig, { fetchImpl, claudeCli }: LlmClientFactoryOptions): ILLMClient {
  const { llmBackend: backend, apiKey, proxyUrl, authToken, localUrl } = config
  return createModelClient(
    { backend, apiKey, proxyUrl, authToken, localUrl },
    {
      fetchImpl,
      claudeCli,
      onClaudeCliUnavailable: () => console.warn('llmBackend "claude-cli" isn\'t available in a plain browser tab (no way to run `claude -p`) — falling back to "proxy".'),
    },
  )
}
