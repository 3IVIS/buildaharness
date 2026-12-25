import type { AssistantConfig } from '@buildaharness/aielia'
import { createWebTools, pageReader } from '../web-context'
import { planMemory, type PlanPlatform } from './plan-services'
import { desktopModel } from '../shared-ui/desktop-model'

/**
 * Plan inside the desktop app: the app's own model connection (the Claude CLI session, or a key kept by the OS), with model calls and pages
 * fetched from Rust, as Write's are (write/desktop-platform.ts). Plans stay in the webview's IndexedDB, as in a browser tab.
 * The Tauri modules are imported when this runs, so a plain browser build never loads them.
 */
export async function desktopPlanPlatform(config: AssistantConfig): Promise<PlanPlatform> {
  const web = config.enableWeb ? await createWebTools(config, true) : undefined
  return {
    memory: planMemory(),
    llm: await desktopModel(config),
    webTools: web,
    readPage: web && pageReader(web),
    hostName: 'app',
  }
}
