import { createLlmClient, type AssistantConfig } from '@buildaharness/aielia'

/**
 * The model client of a desktop screen: model calls leave through the Rust side (which holds the keys), or through the claude CLI. The Tauri
 * modules are imported when this runs, so a plain browser build never loads them.
 */
export async function desktopModel(config: AssistantConfig): Promise<ReturnType<typeof createLlmClient>> {
  const [{ TauriClaudeCliLLMClient }, { createTauriFetch }] = await Promise.all([import('../tauri-claude-cli-llm-client'), import('../tauri-http')])
  return createLlmClient(config, { fetchImpl: createTauriFetch({ modelEndpoint: true }), claudeCli: () => new TauriClaudeCliLLMClient() })
}
