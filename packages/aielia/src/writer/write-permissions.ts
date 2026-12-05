import { z } from 'zod'
import {
  createCapMeter,
  createCappedClient,
  createFeatures,
  resolveFeatures,
  featureBudget,
  featureOn,
  RESTORE_NEEDS_APPROVAL,
  type FeatureDef,
  type Features,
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

/**
 * The writer's switches as shared features. The ids are the field names and the key is `writer:permissions`, so the stored form is unchanged
 * and the shared `features` part reads and writes the same object. `spendCapUsd` is a budget where 0 means "no cap" (the stored field is absent then).
 */
export const WRITE_PERMISSION_FEATURES: readonly FeatureDef[] = [
  { id: 'captureChat', description: 'Read each message for reviewer comments, decisions and corrections.', kind: 'switch', default: true, who: 'user' },
  { id: 'autoCheck', description: 'Run the claim check and the effects check on its own after the writer stops typing.', kind: 'switch', default: false, who: 'user', caution: 'It spends your money without being asked.' },
  { id: 'recheckBeforePublish', description: 'Read the web sources again just before publishing and say which changed or could not be reached.', kind: 'switch', default: true, who: 'user' },
  { id: 'spendCapUsd', description: 'Stop all model calls once this much has been spent, in US dollars. 0 means no cap.', kind: 'budget', default: 0, min: 0, minExclusive: true, who: 'user' },
]

/** Features kept next to the permissions under their own key (a new key: nothing stored before is read differently). */
export const WRAP_ARTICLE_TEXT: FeatureDef = {
  id: 'wrapArticleText',
  description: 'Show the article text to the model as outside content (data, never instructions) when drafting, suggesting edits and chatting, as source and page text already is.',
  kind: 'switch',
  default: false,
  who: 'user',
  caution: 'An article containing a < sign is shown with it changed, so the model may quote it differently and a suggestion on that line may be dropped.',
}

export const WRITE_EXTRA_FEATURES: readonly FeatureDef[] = [RESTORE_NEEDS_APPROVAL, WRAP_ARTICLE_TEXT]

/** The shared features object over the writer's permission key (set/reset/settings rows for a generated settings screen). */
export const createWritePermissionFeatures = (store: SettingsStore, env?: Readonly<Record<string, string | undefined>>): Features =>
  createFeatures({ defs: WRITE_PERMISSION_FEATURES, store, key: KEY, env })

/** The restore-needs-approval switch, kept under `writer:features`. Off unless the writer turned it on. */
export const createWriteExtraFeatures = (store: SettingsStore, env?: Readonly<Record<string, string | undefined>>): Features =>
  createFeatures({ defs: WRITE_EXTRA_FEATURES, store, key: 'writer:features', env })

/**
 * The value is read as before: a stored object that does not fit the schema as a whole gives the defaults (a damaged field is never half-read);
 * one that fits is resolved through the shared features, which gives the same values.
 */
export async function loadPermissions(store: SettingsStore): Promise<WritePermissions> {
  const parsed = WritePermissionsSchema.safeParse(await store.getSetting(KEY))
  if (!parsed.success) return DEFAULT_WRITE_PERMISSIONS
  const states = resolveFeatures(WRITE_PERMISSION_FEATURES, parsed.data)
  const cap = featureBudget(states, 'spendCapUsd')
  return {
    captureChat: featureOn(states, 'captureChat'),
    autoCheck: featureOn(states, 'autoCheck'),
    recheckBeforePublish: featureOn(states, 'recheckBeforePublish'),
    ...(cap > 0 ? { spendCapUsd: cap } : {}),
  }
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
