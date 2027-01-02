/**
 * What a person needs to get a key for each model provider: plain names, one line on who it is for, where the key is made, the steps,
 * and what the key looks like. Shared by every place that asks for a key (Aielia's CLI and chat app, the Studio), so they give the same
 * directions and the same wording. Data and pure functions only: no Node, no DOM (`fetch` is a parameter).
 */
import { messages } from './i18n'
import { checkApiKeyFormat, testApiKey, type KeyProvider, type KeyTestResult } from './parts/provider-setup'

export type KeyedBackend = 'anthropic' | 'openai' | 'openrouter' | 'deepseek'

export interface ProviderGuideInfo {
  backend: KeyedBackend
  /** Plain-language name shown to the user. */
  name: string
  /** One line on who this is for / what it costs, for someone who has never done this before. */
  blurb: string
  /** Where the user creates a key. */
  keyUrl: string
  /** Human-readable form of `keyUrl` for terminals. */
  keyUrlLabel: string
  /** Numbered walkthrough for someone with no account yet — shown before the key prompt. Plain text, no markup. */
  steps: readonly string[]
  /** Optional "protect your wallet" walkthrough, shown alongside `steps`. */
  safety?: { title: string; url: string; urlLabel: string; steps: readonly string[] }
  /** What a valid key starts with — used for a fast, offline sanity check and as the input placeholder. */
  keyPrefix: string
}

const english = {
  openrouterBlurb: 'Best if you’re new to this: one account for many AI models, prepaid credits, and spending limits you control.',
  openrouterTitle: 'Set a spending limit (recommended, 2 minutes)',
  openrouterSafety1: 'Open the Guardrails page and click “New Guardrail”.',
  openrouterSafety2: 'Set a spending cap in dollars — for example $5 per month. Requests are refused once it is reached, so a runaway task can’t surprise you.',
  openrouterSafety3: 'Optional: under model or provider allowlists, pick only the models you’re happy to use (leave empty to allow all).',
  openrouterSafety4: 'Save it, then assign it to the key you just created.',
  openrouterStep1: 'Go to openrouter.ai and sign up (Google, GitHub or email all work).',
  openrouterStep2: 'Add a few dollars of credit at openrouter.ai/settings/credits. $5 goes a long way. Credits are prepaid, so you can’t spend more than you add — leave “auto top-up” off unless you want it.',
  openrouterStep3: 'Open openrouter.ai/keys, click “+ New key”, name it “Aielia”, choose an expiration, and copy the key right away.',
  anthropicBlurb: 'Direct from the makers of Claude. Pay-as-you-go with prepaid credit.',
  anthropicStep1: 'Go to console.anthropic.com and sign up or sign in.',
  anthropicStep2: 'Add a few dollars of credit under Billing (the API is billed separately from a Claude chat subscription).',
  anthropicStep3: 'Open console.anthropic.com/settings/keys, click “Create Key”, and copy it right away.',
  openaiBlurb: 'Pay-as-you-go. Needs billing enabled on your OpenAI account.',
  openaiStep1: 'Go to platform.openai.com and sign up or sign in.',
  openaiStep2: 'Add a few dollars of credit under Billing (the API is billed separately from a ChatGPT subscription).',
  openaiStep3: 'Open platform.openai.com/api-keys, click “Create new secret key”, and copy it right away.',
  deepseekBlurb: 'DeepSeek’s own API: very low prices and a long context. Pay-as-you-go with prepaid balance.',
  deepseekStep1: 'Go to platform.deepseek.com and sign up or sign in.',
  deepseekStep2: 'Top up a few dollars of balance under Top up (usage is deducted from it).',
  deepseekStep3: 'Open platform.deepseek.com/api_keys, click “Create new API key”, and copy it right away.',
}

const guides = (say: (key: keyof typeof english) => string): readonly ProviderGuideInfo[] => [
  {
    backend: 'openrouter',
    name: 'OpenRouter',
    blurb: say('openrouterBlurb'),
    keyUrl: 'https://openrouter.ai/keys',
    keyUrlLabel: 'openrouter.ai/keys',
    keyPrefix: 'sk-or-',
    steps: [
      say('openrouterStep1'),
      say('openrouterStep2'),
      say('openrouterStep3'),
    ],
    safety: {
      title: say('openrouterTitle'),
      url: 'https://openrouter.ai/workspaces/default/guardrails',
      urlLabel: 'openrouter.ai/workspaces/default/guardrails',
      steps: [
        say('openrouterSafety1'),
        say('openrouterSafety2'),
        say('openrouterSafety3'),
        say('openrouterSafety4'),
      ],
    },
  },
  {
    backend: 'anthropic',
    name: 'Anthropic (Claude)',
    blurb: say('anthropicBlurb'),
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyUrlLabel: 'console.anthropic.com/settings/keys',
    keyPrefix: 'sk-ant-',
    steps: [
      say('anthropicStep1'),
      say('anthropicStep2'),
      say('anthropicStep3'),
    ],
  },
  {
    backend: 'openai',
    name: 'OpenAI (ChatGPT models)',
    blurb: say('openaiBlurb'),
    keyUrl: 'https://platform.openai.com/api-keys',
    keyUrlLabel: 'platform.openai.com/api-keys',
    keyPrefix: 'sk-',
    steps: [
      say('openaiStep1'),
      say('openaiStep2'),
      say('openaiStep3'),
    ],
  },
  {
    backend: 'deepseek',
    name: 'DeepSeek',
    blurb: say('deepseekBlurb'),
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyUrlLabel: 'platform.deepseek.com/api_keys',
    keyPrefix: 'sk-',
    steps: [
      say('deepseekStep1'),
      say('deepseekStep2'),
      say('deepseekStep3'),
    ],
  },
]

/** The directions in English, as data. A screen shows `providerGuides()`, which is in the language in use. */
export const PROVIDER_GUIDES: readonly ProviderGuideInfo[] = guides((key) => english[key])

const t = messages('runtime.providers', english)
export const providerGuides = (): readonly ProviderGuideInfo[] => guides((key) => t(key))

export function getProviderGuide(backend: KeyedBackend): ProviderGuideInfo {
  const info = providerGuides().find((p) => p.backend === backend)
  if (!info) throw new Error(`No setup info for backend "${backend}"`)
  return info
}

/** What each provider's key looks like and how to test it (the wording was Aielia's; the checking is provider-setup's). */
const ruleEnglish = {
  keyRule1: 'That looks like an OpenRouter key, not an Anthropic one. Go back and pick OpenRouter, or paste an Anthropic key (starts with sk-ant-).',
  keyRule2: 'Anthropic keys start with sk-ant-. Double-check you copied the right one.',
  keyRule3: 'That looks like an Anthropic key, not an OpenAI one. Go back and pick Anthropic, or paste an OpenAI key (starts with sk-).',
  keyRule4: 'OpenAI keys start with sk-. Double-check you copied the right one.',
  keyRule5: 'That looks like an Anthropic key, not a DeepSeek one. Go back and pick Anthropic, or paste a DeepSeek key (starts with sk-).',
  keyRule6: 'That looks like an OpenRouter key, not a DeepSeek one. Go back and pick OpenRouter, or paste a DeepSeek key (starts with sk-).',
  keyRule7: 'DeepSeek keys start with sk-. Double-check you copied the right one.',
  keyRule8: 'OpenRouter keys start with sk-or-. Double-check you copied the right one.',
}
const ruleText = messages('runtime.key-rules', ruleEnglish)

export const KEY_PROVIDERS: Record<KeyedBackend, Pick<KeyProvider, 'rule' | 'test'>> = {
  anthropic: {
    rule: {
      prefix: 'sk-ant-',
      rejects: [{ prefix: 'sk-or-', get message() { return ruleText('keyRule1') } }],
      get wrongMessage() { return ruleText('keyRule2') },
    },
    test: {
      url: 'https://api.anthropic.com/v1/models?limit=1',
      headers: { 'x-api-key': '{key}', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    },
  },
  openai: {
    rule: {
      prefix: 'sk-',
      rejects: [
        { prefix: 'sk-ant-', get message() { return ruleText('keyRule3') } },
        { prefix: 'sk-or-' },
      ],
      get wrongMessage() { return ruleText('keyRule4') },
    },
    test: { url: 'https://api.openai.com/v1/models', headers: { Authorization: 'Bearer {key}' } },
  },
  deepseek: {
    rule: {
      prefix: 'sk-',
      rejects: [
        { prefix: 'sk-ant-', get message() { return ruleText('keyRule5') } },
        { prefix: 'sk-or-', get message() { return ruleText('keyRule6') } },
      ],
      get wrongMessage() { return ruleText('keyRule7') },
    },
    test: { url: 'https://api.deepseek.com/models', headers: { Authorization: 'Bearer {key}' } },
  },
  openrouter: {
    rule: { prefix: 'sk-or-', get wrongMessage() { return ruleText('keyRule8') } },
    test: { url: 'https://openrouter.ai/api/v1/key', headers: { Authorization: 'Bearer {key}' } },
  },
}

/** The provider as a keyed backend, or undefined for one that has no key directions here (a proxy, a local program). */
export function keyedBackend(name: string): KeyedBackend | undefined {
  return PROVIDER_GUIDES.find((p) => p.backend === name)?.backend
}

/** Offline check of a pasted key for a provider: null when it looks plausible, otherwise a sentence for the person. */
export function checkProviderKey(backend: KeyedBackend, key: string): string | null {
  return checkApiKeyFormat(KEY_PROVIDERS[backend], key)
}

/** Asks the provider a free, read-only question to find out whether the key is accepted. Never throws. */
export async function testProviderKey(backend: KeyedBackend, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyTestResult> {
  return testApiKey({ name: getProviderGuide(backend).name, test: KEY_PROVIDERS[backend].test }, key, fetchImpl)
}
