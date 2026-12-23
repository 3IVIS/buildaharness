import { classifyPlanCall, createLlmClient, createPlanStoreService, PLAN_ACTIVITY_KEY, defaultWriteModels, loadPermissions, savePermissions, suggestedModels, type AssistantConfig, type PlanStoreService, type WritePermissions } from '@buildaharness/aielia'
import { createActivityLog, createWriteConnection, IndexedDBAdapter, type ActivityLog, type ILLMClient, type MemoryAdapter, type SpendStore, type WriteConnection as ModelConnection } from '@buildaharness/runtime'

/** What the Plan page needs from the outside: the plan store, and the model connection with its spending cap. */
export interface PlanServices {
  plans: PlanStoreService
  /** Every model call goes through `connection.llm`, so the cap holds. Direct editing makes none. */
  connection: ModelConnection<WritePermissions>
  settings: SpendStore
  /** One record per model job, kept only in this browser or app. */
  activity: ActivityLog
  hostName: 'browser' | 'app'
}

export interface PlanPlatform {
  memory: MemoryAdapter
  /** Absent when no model is set up yet: the plan can still be edited by hand. */
  llm?: ILLMClient
  hostName: 'browser' | 'app'
}

const noModel = async (): Promise<never> => {
  throw new Error('No model is connected. Add a key in Settings.')
}
const NO_MODEL: ILLMClient = { callChat: noModel, callChatStructured: noModel, callChatStream: noModel } as unknown as ILLMClient

export async function createPlanServices(config: AssistantConfig, platform: PlanPlatform): Promise<PlanServices> {
  const { memory } = platform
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
    llm: platform.llm ?? NO_MODEL,
    backend,
    defaults: defaultWriteModels(backend, config.model),
    suggestions: suggestedModels(backend),
    keys: { chat: 'planner:model-chat', auto: 'planner:model-auto' },
    // Each step's spend is counted under its own name; the chat loop is the one worth caching.
    callTypes: { classify: classifyPlanCall, cachedTypes: ['chat'] },
    loadPermissions: () => loadPermissions(settings),
    savePermissions: (p) => savePermissions(settings, p),
  })
  return { plans: createPlanStoreService({ memory }), connection, settings, activity: createActivityLog(settings, PLAN_ACTIVITY_KEY), hostName: platform.hostName }
}

export const planMemory = (): MemoryAdapter => new IndexedDBAdapter({ namespace: 'aielia-plan' })

/** A plain browser tab: IndexedDB storage and the visitor's own key, when there is one. */
export function webPlanServices(config: AssistantConfig, connected: boolean): Promise<PlanServices> {
  return createPlanServices(config, { memory: planMemory(), llm: connected ? createLlmClient(config, { claudeCli: () => undefined }) : undefined, hostName: 'browser' })
}
