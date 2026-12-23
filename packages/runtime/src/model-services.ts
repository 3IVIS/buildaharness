// The model services every node uses: choosing a backend's client, then hedging and the spend cap around it. A surface
// builds one client here and hands it to the flow context and to the node ports alike.
import { AnthropicLLMClient } from './anthropic-client'
import { withSideCallPolicy, type SideCallPolicyOptions } from './hedging'
import { LLMClient, type ILLMClient } from './llm-client'
import { createRefusingClient } from './parts/sample-mode'
import { DEEPSEEK_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL, OPENROUTER_DEFAULT_MODEL } from './model-defaults'
import {
  OpenAICompatibleLLMClient,
  DEEPSEEK_BASE_URL,
  DEEPSEEK_EXTRA_BODY,
  OPENAI_BASE_URL,
  OPENROUTER_BASE_URL,
  OPENROUTER_EXTRA_HEADERS,
} from './openai-compatible-client'
import { withSpendCap, type SpendCapOptions, type SpendMeter } from './spend'

export type ModelBackend = 'proxy' | 'claude-cli' | 'anthropic' | 'openai' | 'openrouter' | 'deepseek'

export interface ModelBackendConfig {
  backend: ModelBackend
  apiKey?: string
  proxyUrl: string
  authToken: string
}

export interface ModelClientPlatform {
  /** Passed to every HTTP client. */
  fetchImpl?: typeof fetch
  /** The surface's own claude-cli client; undefined where `claude -p` cannot run, and the proxy is used instead. */
  claudeCli: () => ILLMClient | undefined
  onClaudeCliUnavailable?: () => void
}

/** What a call says when the chosen provider has no key: plain words for a chat line. */
export const NO_KEY_MESSAGE = 'No AI key is set. Add your key in Settings, then send your message again.'

const KEYED: readonly ModelBackend[] = ['anthropic', 'openai', 'openrouter', 'deepseek']

/** The one switch over the backends. Only the claude-cli client and `fetch` differ per surface. */
export function createModelClient(config: ModelBackendConfig, { fetchImpl, claudeCli, onClaudeCliUnavailable }: ModelClientPlatform): ILLMClient {
  const proxy = () => new LLMClient({ proxyUrl: config.proxyUrl, authToken: config.authToken, fetchImpl })
  // without a key these providers can only answer "unauthorised", so say what to do instead of calling them
  if (KEYED.includes(config.backend) && !config.apiKey?.trim()) return createRefusingClient(NO_KEY_MESSAGE)
  switch (config.backend) {
    case 'claude-cli': {
      const client = claudeCli()
      if (client) return client
      onClaudeCliUnavailable?.()
      return proxy()
    }
    case 'anthropic':
      return new AnthropicLLMClient({ apiKey: config.apiKey ?? '', fetchImpl })
    case 'openai':
      return new OpenAICompatibleLLMClient({ apiKey: config.apiKey ?? '', baseUrl: OPENAI_BASE_URL, defaultModel: OPENAI_DEFAULT_MODEL, fetchImpl })
    case 'openrouter':
      return new OpenAICompatibleLLMClient({
        apiKey: config.apiKey ?? '',
        baseUrl: OPENROUTER_BASE_URL,
        defaultModel: OPENROUTER_DEFAULT_MODEL,
        extraHeaders: OPENROUTER_EXTRA_HEADERS,
        fetchImpl,
      })
    case 'deepseek':
      return new OpenAICompatibleLLMClient({
        apiKey: config.apiKey ?? '',
        baseUrl: DEEPSEEK_BASE_URL,
        defaultModel: DEEPSEEK_DEFAULT_MODEL,
        extraBody: DEEPSEEK_EXTRA_BODY,
        fetchImpl,
      })
    case 'proxy':
      return proxy()
  }
}

export interface ModelServiceOptions {
  /** Hedging of small structured calls; on unless false. */
  hedge?: SideCallPolicyOptions | false
  spendCap?: { meter: SpendMeter; getCap: () => number | undefined } & SpendCapOptions
}

/**
 * The cap goes outside the hedge: it is checked once per call, and what every attempt reports is still counted.
 * Budgets (budget.ts) go outside both, so a hedged call counts as one.
 */
export function createModelServices(client: ILLMClient, { hedge = {}, spendCap }: ModelServiceOptions = {}): ILLMClient {
  const hedged = hedge === false ? client : withSideCallPolicy(client, hedge)
  if (!spendCap) return hedged
  const { meter, getCap, ...options } = spendCap
  return withSpendCap(hedged, meter, getCap, options)
}
