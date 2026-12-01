import { z } from 'zod'
import {
  createCapMeter,
  createCappedClient,
  type ChatMessage,
  type ILLMClient,
  type ModelPricing,
  type SettingsStore,
  type SpendMeter,
} from '@buildaharness/runtime'
import { classifyCall, type CallType } from './write-spend.js'

/**
 * The permission list (T11): what the assistant may do on its own in Aielia Write, with defaults the writer can change, and
 * a spending cap that stops model calls once reached. Changes the text only ever as suggestions (T9), so there is no
 * "edit directly" permission to grant. Pure data plus the writer's binding of the shared capped client; storage goes through the shared `SettingsStore`.
 */

export const WritePermissionsSchema = z.object({
  /** Read each message for reviewer comments, decisions and corrections (T13). On by default; off means nothing is recorded from chat. */
  captureChat: z.boolean(),
  /** Run the claim check and the effects check on its own after the writer stops typing. Off by default: it spends the writer's money without being asked. */
  autoCheck: z.boolean(),
  /** Read the web sources again just before publishing, and say which changed or could not be reached. On by default: it costs a model call only for a page that changed. Publishing is never blocked by it. */
  recheckBeforePublish: z.boolean().default(true),
  /** Stop all model calls once this much has been spent in this browser, in US dollars. Unset means no cap. */
  spendCapUsd: z.number().positive().optional(),
})
export type WritePermissions = z.infer<typeof WritePermissionsSchema>

export const DEFAULT_WRITE_PERMISSIONS: WritePermissions = { captureChat: true, autoCheck: false, recheckBeforePublish: true }

const KEY = 'writer:permissions'

export type { SettingsStore } from '@buildaharness/runtime'

export async function loadPermissions(store: SettingsStore): Promise<WritePermissions> {
  const parsed = WritePermissionsSchema.safeParse(await store.getSetting(KEY))
  return parsed.success ? parsed.data : DEFAULT_WRITE_PERMISSIONS
}

export async function savePermissions(store: SettingsStore, permissions: WritePermissions): Promise<void> {
  await store.setSetting(KEY, WritePermissionsSchema.parse(permissions))
}

export { SpendCapReachedError, UnpricedModelError, estimateInputTokens, withEstimatedInput, type SpendMeter, type SpendSnapshot, type CountedUsage } from '@buildaharness/runtime'

/** The writer's running total, under the keys it has always used so a saved total carries over. A model with no known price is refused while a cap is set. */
export const createSpendMeter = (store: SettingsStore, pricing: ModelPricing): Promise<SpendMeter> =>
  createCapMeter(store, pricing, { keys: { total: 'writer:spent-usd', byType: 'writer:spent-by-type' } })

/**
 * The shared capped client with the writer's call types. Every model step in the article service fails closed on an error
 * (nothing is marked checked), so hitting the cap degrades to "not checked", never to a wrong result.
 */
export function withSpendCap(
  inner: ILLMClient,
  meter: SpendMeter,
  getCap: () => number | undefined,
  /** The type of a call no step has named; Email passes its own (a mail step falls back to the writer's types, then to chat). */
  classify: (messages: readonly ChatMessage[]) => CallType = classifyCall,
  /** Call types whose conversation is sent again at each step, so the provider is asked to cache it. The chat is such a loop. */
  cachedTypes: readonly string[] = ['chat'],
): ILLMClient {
  return createCappedClient(inner, meter, { getCapUsd: getCap, classify: (messages) => classify(messages).id, cachedTypes })
}
