import { buildPlanAssistantOptions, classifyPlanCall, createLlmClient, PersonalAssistant, WEB_FEATURES, type AssistantPlatform, type PlanChatPort, createPlanStoreService, PLAN_ACTIVITY_KEY, defaultWriteModels, loadPermissions, savePermissions, suggestedModels, type AssistantConfig, type PlanStoreService, type WritePermissions } from '@buildaharness/aielia'
import { createActivityLog, createRefusingClient, createWriteConnection, NO_KEY_MESSAGE, IndexedDBAdapter, type ActivityLog, type ILLMClient, type MemoryAdapter, type SpendStore, type WriteConnection as ModelConnection } from '@buildaharness/runtime'

import { createWebTools, pageReader } from '../web-context'
import { announcingPlanWrites } from './plan-tabs'

/** What the Plan page needs from the outside: the plan store, and the model connection with its spending cap. */
export interface PlanServices {
  plans: PlanStoreService
  /** Every model call goes through `connection.llm`, so the cap holds. Direct editing makes none. */
  connection: ModelConnection<WritePermissions>
  settings: SpendStore
  /** One record per model job, kept only in this browser or app. */
  activity: ActivityLog
  hostName: 'browser' | 'app'
  /** The usual assistant over the plan, for a message that is answered and not turned into a change. */
  assistant(port: PlanChatPort, model: string): Promise<Pick<PersonalAssistant, 'turn'>>
  /** Removes every plan with its versions and history, the chat, the settings and the spending record kept for Plan. */
  deleteAllData(): Promise<void>
  /** Reads a page a message points to. Absent: this host cannot. */
  readPage?: (url: string) => Promise<string>
  /** Set when there is no model to call: what the chat says instead. */
  noModel?: string
  /** Which backend the model calls, to say what a refused key or token is. */
  backend?: AssistantConfig['llmBackend']
}

export interface PlanPlatform {
  memory: MemoryAdapter
  /** Absent when no model is set up yet: the plan can still be edited by hand. */
  llm?: ILLMClient
  hostName: 'browser' | 'app'
  /** What to say when `llm` is only a stand-in that refuses (the sample). */
  noModel?: string
  webTools?: AssistantPlatform['webTools']
  readPage?: (url: string) => Promise<string>
}


export async function createPlanServices(config: AssistantConfig, platform: PlanPlatform): Promise<PlanServices> {
  const memory = announcingPlanWrites(platform.memory)
  const settings: SpendStore = {
    getSetting: (key) => memory.get(`planner:setting:${key}`),
    async setSetting(key, value) {
      if (value === undefined) await memory.delete(`planner:setting:${key}`)
      else await memory.set(`planner:setting:${key}`, value)
    },
  }
  const backend = config.llmBackend
  const connection = await createWriteConnection({
    store: settings,
    llm: platform.llm ?? createRefusingClient(NO_KEY_MESSAGE),
    backend,
    defaults: defaultWriteModels(backend, config.model),
    suggestions: suggestedModels(backend),
    keys: { chat: 'planner:model-chat', auto: 'planner:model-auto' },
    // Each step's spend is counted under its own name; the chat loop is the one worth caching.
    callTypes: { classify: classifyPlanCall, cachedTypes: ['chat'] },
    loadPermissions: () => loadPermissions(settings),
    savePermissions: (p) => savePermissions(settings, p),
  })
  const assistant: PlanServices['assistant'] = async (port, model) =>
    PersonalAssistant.create(buildPlanAssistantOptions({ ...config, model }, { llmClient: connection.llm, memory, webTools: platform.webTools, features: WEB_FEATURES }, port))
  const plans = createPlanStoreService({ memory })
  // Plan's storage holds nothing but Plan's data, so all of it goes; a store that cannot be cleared loses at least the plans.
  const deleteAllData = async (): Promise<void> => {
    if (memory.clear) await memory.clear()
    else for (const p of await plans.list()) await plans.remove(p.id)
    connection.reset()
  }
  return { backend: config.llmBackend, plans, deleteAllData, connection, settings, activity: createActivityLog(settings, PLAN_ACTIVITY_KEY), hostName: platform.hostName, assistant, readPage: platform.readPage, noModel: platform.noModel ?? (platform.llm ? undefined : NO_KEY_MESSAGE) }
}

export const planMemory = (): MemoryAdapter => new IndexedDBAdapter({ namespace: 'aielia-plan' })

/** A plain browser tab: IndexedDB storage and the visitor's own key, when there is one. */
export async function webPlanServices(config: AssistantConfig, connected: boolean): Promise<PlanServices> {
  const web = connected && config.enableWeb ? await createWebTools(config, false) : undefined
  return createPlanServices(config, { webTools: web, readPage: web && pageReader(web), memory: planMemory(), llm: connected ? createLlmClient(config, { claudeCli: () => undefined }) : undefined, hostName: 'browser' })
}
