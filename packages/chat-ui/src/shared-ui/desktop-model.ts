import { createLlmClient, type AssistantConfig } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'

/**
 * The model client of a screen of the desktop app: the app's own connection (the Claude CLI session, or a key, with the request made from
 * Rust). No file or shell tools, whatever the chat has switched on. The Tauri modules are imported when this runs, so a plain browser build
 * never loads them.
 */
export async function desktopModel(config: AssistantConfig): Promise<ILLMClient> {
  const [{ TauriClaudeCliLLMClient }, { createTauriFetch }] = await Promise.all([import('../tauri-claude-cli-llm-client'), import('../tauri-http')])
  return createLlmClient(config, { fetchImpl: createTauriFetch({ modelEndpoint: true }), claudeCli: () => new TauriClaudeCliLLMClient() })
}
