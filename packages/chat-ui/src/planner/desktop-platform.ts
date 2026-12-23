import { createLlmClient, type AssistantConfig } from '@buildaharness/aielia'
import { createWebTools, pageReader } from '../web-context'
import { planMemory, type PlanPlatform } from './plan-services'

/**
 * Plan inside the desktop app: the app's own model connection (the Claude CLI session, or a key kept by the OS), with model calls and pages
 * fetched from Rust, as Write's are (write/desktop-platform.ts). Plans stay in the webview's IndexedDB, as in a browser tab.
 * The Tauri modules are imported when this runs, so a plain browser build never loads them.
 */
export async function desktopPlanPlatform(config: AssistantConfig): Promise<PlanPlatform> {
  const [{ TauriClaudeCliLLMClient }, { createTauriFetch }] = await Promise.all([import('../tauri-claude-cli-llm-client'), import('../tauri-http')])
  const web = config.enableWeb ? await createWebTools(config, true) : undefined
  return {
    memory: planMemory(),
    llm: createLlmClient(config, { fetchImpl: createTauriFetch({ modelEndpoint: true }), claudeCli: () => new TauriClaudeCliLLMClient() }),
    webTools: web,
    readPage: web && pageReader(web),
    hostName: 'app',
  }
}
