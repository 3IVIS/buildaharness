import { createCapMeter, textModelOf, type ILLMClient, type ModelPricing, type SettingsStore, type SpendMeter, type TextModel } from '@buildaharness/runtime'
import { withSpendCap } from './writer/write-permissions.js'
import { MAIL_CACHED_TYPES, MAIL_SPEND_KEYS, classifyMailCall } from './email/mail-spend.js'

/**
 * Every mail model call goes through here: the client is wrapped by the shared capped client (through the writer's `withSpendCap`) with the mail call types, so the
 * meter counts it by type and no call starts once the cap is reached. This file sits outside `email/` because the modules there may
 * not import an LLM client (F8 source scan); they take a text function, and this builds that function.
 */
export function withMailSpendCap(inner: ILLMClient, meter: SpendMeter, getCap: () => number | undefined): ILLMClient {
  return withSpendCap(inner, meter, getCap, classifyMailCall, MAIL_CACHED_TYPES)
}

/** The `(system, user) => text` function the email modules take (triage, drafting, rules, voice, intent, summaries), counted and capped. */
export function createCappedMailModel(inner: ILLMClient, meter: SpendMeter, getCap: () => number | undefined): TextModel {
  return textModelOf(withMailSpendCap(inner, meter, getCap))
}

/** The running total of what mail calls cost, kept in `store` so a restart does not reset the cap. A model with no known price is refused while a cap is set. */
export function createMailSpendMeter(store: SettingsStore, pricing: ModelPricing): Promise<SpendMeter> {
  return createCapMeter(store, pricing, { keys: MAIL_SPEND_KEYS })
}
