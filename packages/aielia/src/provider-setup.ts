/**
 * Provider metadata + API-key checking shared by every first-run surface (the CLI's
 * first-run.ts and chat-ui's SetupWizard), so the CLI and the GUI give a new user the same
 * names, "where do I get a key" links, and error wording instead of drifting apart.
 *
 * Browser-safe on purpose (no Node imports; `fetch` is injectable) — it is re-exported from
 * index.ts and imported by chat-ui.
 */

import { cleanApiKey, PROVIDER_GUIDES, providerGuides, KEY_PROVIDERS as SHARED_KEY_PROVIDERS, checkProviderKey, testProviderKey, type KeyProvider, type KeyTestResult } from '@buildaharness/runtime'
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

function withGuides(guides: typeof PROVIDER_GUIDES): readonly ProviderSetupInfo[] {
  return guides.map((p) => (p.backend === 'openrouter' ? { ...p, guide: SETUP_GUIDES.openrouter } : p))
}

/** The shared provider directions (runtime), with Aielia's own website guide where there is one. */
export const PROVIDER_SETUP: readonly ProviderSetupInfo[] = withGuides(PROVIDER_GUIDES)

/** `PROVIDER_SETUP` in the language in use: what a screen shows. */
export const providerSetup = (): readonly ProviderSetupInfo[] => withGuides(providerGuides())

export function getProviderSetup(backend: KeyedBackend): ProviderSetupInfo {
  const info = providerSetup().find((p) => p.backend === backend)
  if (!info) throw new Error(`No setup info for backend "${backend}"`)
  return info
}

/** What each provider's key looks like and how to test it: shared (runtime). */
export const KEY_PROVIDERS: Record<KeyedBackend, Pick<KeyProvider, 'rule' | 'test'>> = SHARED_KEY_PROVIDERS

/**
 * Offline check for the mistakes a first-timer actually makes: pasting nothing, pasting a key
 * for a different provider, or pasting a sentence. Returns null when the key looks plausible
 * (which is not the same as valid — see testApiKey), otherwise a message to show the user.
 */
export function checkApiKeyFormat(backend: KeyedBackend, key: string): string | null {
  getProviderSetup(backend)
  return checkProviderKey(backend, key)
}

/**
 * Asks the provider a free, read-only question ("list models" / "who am I") to find out
 * whether the key is accepted, so a typo surfaces during setup instead of as an opaque error
 * on the user's first message. Never throws.
 */
export async function testApiKey(backend: KeyedBackend, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyTestResult> {
  getProviderSetup(backend)
  return testProviderKey(backend, key, fetchImpl)
}
