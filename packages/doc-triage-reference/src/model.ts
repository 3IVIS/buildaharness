// The model, behind a spending cap. Every call is counted; once the total reaches the cap no call starts.
import {
  createCapMeter,
  createCappedClient,
  createModelClient,
  defaultModelForBackend,
  withCallType,
  type CapMeter,
  type ILLMClient,
  type SettingsStore,
} from '@buildaharness/runtime'
import { NEEDS_ACTION } from './judgements/needs-action.js'
import type { Config } from './settings.js'

export interface Model {
  meter: CapMeter
  /** The text model a judgement takes: the instructions, the user message, and a signal that cancels the call. */
  askNeedsAction(system: string, user: string, signal?: AbortSignal): Promise<string>
}

export async function createModel(config: Config, store: SettingsStore, client?: ILLMClient): Promise<Model> {
  const inner =
    client ??
    createModelClient({ backend: config.backend, apiKey: config.apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined })
  const meter = await createCapMeter(
    store,
    { backend: config.backend, model: defaultModelForBackend(config.backend) },
    { keys: { total: 'doc-triage:spent-usd', byType: 'doc-triage:spent-by-type' } },
  )
  const capped = withCallType(createCappedClient(inner, meter, { getCapUsd: () => config.capUsd }), 'needs-action')
  return {
    meter,
    askNeedsAction: (system, user, signal) =>
      capped.callChatSync(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        { temperature: NEEDS_ACTION.temperature, maxTokens: NEEDS_ACTION.maxTokens, ...(signal ? { signal } : {}) },
      ),
  }
}
