import { defineSettings } from '@buildaharness/runtime'

export const BACKENDS = ['anthropic', 'openai', 'openrouter', 'deepseek'] as const
export type Backend = (typeof BACKENDS)[number]

export interface Config {
  folder?: string
  backend: Backend
  apiKey?: string
  /** Spending cap in dollars: no model call starts once this much has been spent. */
  capUsd: number
}

export const settings = defineSettings<Config>({
  folder: { type: 'string', env: 'DOCTRIAGE_FOLDER', help: 'The folder of documents' },
  backend: { type: 'enum', choices: BACKENDS, default: 'anthropic', env: 'DOCTRIAGE_BACKEND', help: 'Which model provider to use' },
  apiKey: { type: 'string', secret: true, env: 'DOCTRIAGE_API_KEY', help: "The provider's API key" },
  capUsd: { type: 'positive', default: 1, env: 'DOCTRIAGE_CAP_USD', help: 'No model call starts once this much has been spent, in dollars' },
})
