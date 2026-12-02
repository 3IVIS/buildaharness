/**
 * First-run setup for the CLI. `npx @buildaharness/aielia` with no
 * env vars and no persisted config used to land on the default `proxy` backend
 * pointed at `http://localhost:8787` — a proxy almost nobody running it for the
 * first time has, so every turn failed with a connection error and no hint about
 * what to do. This runs one short interactive pass instead: ask for a provider
 * + API key, and persist the choice via the same ConfigStore `/config set`
 * writes to.
 *
 * Split out of cli.ts (like non-interactive-mode.ts / error-classifier.ts) so it
 * can be unit-tested without a live REPL: every side-effecting dependency —
 * reading a line, testing a key — is injected.
 */

import type { AssistantConfig, ConfigStore } from './config.js'
import { runFirstRun, type FirstRunCopy } from '@buildaharness/runtime'
import { KEY_PROVIDERS, PROVIDER_SETUP, type KeyTestResult, type KeyedBackend } from './provider-setup.js'

export interface FirstRunDeps {
  configStore: ConfigStore
  /** Result of `configStore.load()` — the setup is skipped entirely if this already names a backend/key. */
  persisted: Partial<AssistantConfig>
  /** Keys pinned by an env var (ASSISTANT_LLM_BACKEND etc.) — also a signal the user has already chosen. */
  overriddenKeys: ReadonlySet<keyof AssistantConfig>
  /** False for piped/scripted stdin — setup is skipped and today's behavior (proxy default) is kept. */
  isInteractive: boolean
  /** Reads one line from the user, already trimmed. */
  ask: (question: string) => Promise<string>
  /** Where to print prompts/status (defaults to process.stdout in cli.ts). */
  log: (line: string) => void
  /** Live-checks a key against the provider. Optional so unit tests can skip the network; cli.ts passes the real testApiKey. */
  testKey?: (backend: KeyedBackend, key: string) => Promise<KeyTestResult>
}

/** The wording only Aielia knows. */
const FIRST_RUN_COPY: FirstRunCopy = {
  appName: 'Aielia',
  welcome: [
    'Welcome to Aielia! 👋  Let’s get you set up — it takes about a minute.',
    '',
    'Aielia needs an AI model to think with. Pick where that comes from below.',
    '(You can change this any time with /config, or press Ctrl+C to skip.)',
  ],
  skipped: [
    'Skipped. Until you set a provider, Aielia will try the "proxy" backend (needs',
    '@buildaharness/proxy running on :8787). To set one up later, run:',
    '  /config set llmBackend <anthropic|openai|openrouter|deepseek>',
    '  /config set apiKey <your key>',
  ],
  noKey: (backend) => [
    'No working key entered, so nothing was saved. Run Aielia again to retry, or use',
    '/config set llmBackend ' + backend + '  then  /config set apiKey <key>',
  ],
  saved: (name) => [
    `✓ You’re all set — using ${name}. Say hello!`,
    '  Your key is saved on this computer in ~/.buildaharness/personal-assistant/config.json',
    '  (plain text, like a .env file) — don’t share that file.',
  ],
}

/** Any of these present means the user has already configured a backend — don't re-prompt. */
function alreadyConfigured(deps: FirstRunDeps): boolean {
  const { persisted, overriddenKeys } = deps
  if (persisted.llmBackend !== undefined) return true
  if (persisted.apiKey !== undefined || persisted.authToken !== undefined) return true
  for (const key of ['llmBackend', 'apiKey', 'authToken', 'proxyUrl'] as const) {
    if (overriddenKeys.has(key)) return true
  }
  return false
}

/**
 * Runs the first-run pass if needed. Returns the persisted config to use from
 * here on — unchanged when setup was skipped or the user bailed out, or a fresh
 * object reflecting what was just written.
 */
export async function maybeRunFirstRunSetup(deps: FirstRunDeps): Promise<Partial<AssistantConfig>> {
  const { configStore, persisted, isInteractive, ask, log, testKey } = deps

  if (alreadyConfigured(deps)) return persisted
  if (!isInteractive) return persisted

  // The flow itself is the shared first_run part (runtime); this file holds Aielia's wording and what is saved.
  const { patch } = await runFirstRun(
    {
      providers: PROVIDER_SETUP.map((p) => ({ ...p, id: p.backend, rule: KEY_PROVIDERS[p.backend].rule })),
      copy: FIRST_RUN_COPY,
      patchFor: (backend, key) => ({ llmBackend: backend, apiKey: key }),
    },
    {
      ask,
      log,
      save: (saved) => configStore.save(saved as Partial<AssistantConfig>),
      ...(testKey ? { testKey: (backend, key) => testKey(backend as KeyedBackend, key) } : {}),
    },
  )
  return patch ? { ...persisted, ...(patch as Partial<AssistantConfig>) } : persisted
}
