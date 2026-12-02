/**
 * Provider metadata + API-key checking shared by every first-run surface (the CLI's
 * first-run.ts and chat-ui's SetupWizard), so the CLI and the GUI give a new user the same
 * names, "where do I get a key" links, and error wording instead of drifting apart.
 *
 * Browser-safe on purpose (no Node imports; `fetch` is injectable) — it is re-exported from
 * index.ts and imported by chat-ui.
 */

import { cleanApiKey, checkApiKeyFormat as checkFormat, testApiKey as testKey, type KeyProvider, type KeyTestResult } from '@buildaharness/runtime'
import type { AssistantConfig } from './config.js'

// The key checks are the shared provider_setup part (runtime); this file holds Aielia's providers and wording.
export { cleanApiKey }
export type { KeyTestResult }

export type KeyedBackend = Extract<AssistantConfig['llmBackend'], 'anthropic' | 'openai' | 'openrouter' | 'deepseek'>

/** A step-by-step page on the website, shown after the short in-app directions for readers who want every step spelled out. */
export interface SetupGuide {
  url: string
  /** Human-readable form of `url` for terminals and for the desktop app, which can only show the address to copy. */
  label: string
}

/** The website's setup pages (myaielia.com). One place, so the CLI, the setup wizard, Settings and Write all point to the same pages. */
export const SETUP_GUIDES = {
  openrouter: { url: 'https://myaielia.com/setup-openrouter', label: 'myaielia.com/setup-openrouter' },
  braveSearch: { url: 'https://myaielia.com/setup-brave-search', label: 'myaielia.com/setup-brave-search' },
} as const satisfies Record<string, SetupGuide>

export interface ProviderSetupInfo {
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
  /** A longer, step-by-step page on the website for this provider, when there is one. */
  guide?: SetupGuide
  /** What a valid key starts with — used for a fast, offline sanity check and as the input placeholder. */
  keyPrefix: string
}

export const PROVIDER_SETUP: readonly ProviderSetupInfo[] = [
  {
    backend: 'openrouter',
    name: 'OpenRouter',
    blurb: 'Best if you’re new to this: one account for many AI models, prepaid credits, and spending limits you control.',
    keyUrl: 'https://openrouter.ai/keys',
    keyUrlLabel: 'openrouter.ai/keys',
    keyPrefix: 'sk-or-',
    guide: SETUP_GUIDES.openrouter,
    steps: [
      'Go to openrouter.ai and sign up (Google, GitHub or email all work).',
      'Add a few dollars of credit at openrouter.ai/settings/credits. $5 goes a long way. Credits are prepaid, so you can’t spend more than you add — leave “auto top-up” off unless you want it.',
      'Open openrouter.ai/keys, click “+ New key”, name it “Aielia”, choose an expiration, and copy the key right away.',
    ],
    safety: {
      title: 'Set a spending limit (recommended, 2 minutes)',
      url: 'https://openrouter.ai/workspaces/default/guardrails',
      urlLabel: 'openrouter.ai/workspaces/default/guardrails',
      steps: [
        'Open the Guardrails page and click “New Guardrail”.',
        'Set a spending cap in dollars — for example $5 per month. Requests are refused once it is reached, so a runaway task can’t surprise you.',
        'Optional: under model or provider allowlists, pick only the models you’re happy to use (leave empty to allow all).',
        'Save it, then assign it to the key you just created.',
      ],
    },
  },
  {
    backend: 'anthropic',
    name: 'Anthropic (Claude)',
    blurb: 'Direct from the makers of Claude. Pay-as-you-go with prepaid credit.',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyUrlLabel: 'console.anthropic.com/settings/keys',
    keyPrefix: 'sk-ant-',
    steps: [
      'Go to console.anthropic.com and sign up or sign in.',
      'Add a few dollars of credit under Billing (the API is billed separately from a Claude chat subscription).',
      'Open console.anthropic.com/settings/keys, click “Create Key”, and copy it right away.',
    ],
  },
  {
    backend: 'openai',
    name: 'OpenAI (ChatGPT models)',
    blurb: 'Pay-as-you-go. Needs billing enabled on your OpenAI account.',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyUrlLabel: 'platform.openai.com/api-keys',
    keyPrefix: 'sk-',
    steps: [
      'Go to platform.openai.com and sign up or sign in.',
      'Add a few dollars of credit under Billing (the API is billed separately from a ChatGPT subscription).',
      'Open platform.openai.com/api-keys, click “Create new secret key”, and copy it right away.',
    ],
  },
  {
    backend: 'deepseek',
    name: 'DeepSeek',
    blurb: 'DeepSeek’s own API: very low prices and a long context. Pay-as-you-go with prepaid balance.',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyUrlLabel: 'platform.deepseek.com/api_keys',
    keyPrefix: 'sk-',
    steps: [
      'Go to platform.deepseek.com and sign up or sign in.',
      'Top up a few dollars of balance under Top up (usage is deducted from it).',
      'Open platform.deepseek.com/api_keys, click “Create new API key”, and copy it right away.',
    ],
  },
]

export function getProviderSetup(backend: KeyedBackend): ProviderSetupInfo {
  const info = PROVIDER_SETUP.find((p) => p.backend === backend)
  if (!info) throw new Error(`No setup info for backend "${backend}"`)
  return info
}

/** What each provider's key looks like and how to test it. The wording is Aielia's; the checking is the part's. */
export const KEY_PROVIDERS: Record<KeyedBackend, Pick<KeyProvider, 'rule' | 'test'>> = {
  anthropic: {
    rule: {
      prefix: 'sk-ant-',
      rejects: [{ prefix: 'sk-or-', message: 'That looks like an OpenRouter key, not an Anthropic one. Go back and pick OpenRouter, or paste an Anthropic key (starts with sk-ant-).' }],
      wrongMessage: 'Anthropic keys start with sk-ant-. Double-check you copied the right one.',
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
        { prefix: 'sk-ant-', message: 'That looks like an Anthropic key, not an OpenAI one. Go back and pick Anthropic, or paste an OpenAI key (starts with sk-).' },
        { prefix: 'sk-or-' },
      ],
      wrongMessage: 'OpenAI keys start with sk-. Double-check you copied the right one.',
    },
    test: { url: 'https://api.openai.com/v1/models', headers: { Authorization: 'Bearer {key}' } },
  },
  deepseek: {
    rule: {
      prefix: 'sk-',
      rejects: [
        { prefix: 'sk-ant-', message: 'That looks like an Anthropic key, not a DeepSeek one. Go back and pick Anthropic, or paste a DeepSeek key (starts with sk-).' },
        { prefix: 'sk-or-', message: 'That looks like an OpenRouter key, not a DeepSeek one. Go back and pick OpenRouter, or paste a DeepSeek key (starts with sk-).' },
      ],
      wrongMessage: 'DeepSeek keys start with sk-. Double-check you copied the right one.',
    },
    test: { url: 'https://api.deepseek.com/models', headers: { Authorization: 'Bearer {key}' } },
  },
  openrouter: {
    rule: { prefix: 'sk-or-', wrongMessage: 'OpenRouter keys start with sk-or-. Double-check you copied the right one.' },
    test: { url: 'https://openrouter.ai/api/v1/key', headers: { Authorization: 'Bearer {key}' } },
  },
}

/**
 * Offline check for the mistakes a first-timer actually makes: pasting nothing, pasting a key
 * for a different provider, or pasting a sentence. Returns null when the key looks plausible
 * (which is not the same as valid — see testApiKey), otherwise a message to show the user.
 */
export function checkApiKeyFormat(backend: KeyedBackend, key: string): string | null {
  getProviderSetup(backend)
  return checkFormat(KEY_PROVIDERS[backend], key)
}

/**
 * Asks the provider a free, read-only question ("list models" / "who am I") to find out
 * whether the key is accepted, so a typo surfaces during setup instead of as an opaque error
 * on the user's first message. Never throws.
 */
export async function testApiKey(backend: KeyedBackend, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyTestResult> {
  return testKey({ name: getProviderSetup(backend).name, test: KEY_PROVIDERS[backend].test }, key, fetchImpl)
}
