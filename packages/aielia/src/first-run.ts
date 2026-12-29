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
    '(You can change this any time with /config, or just press Enter to skip.)',
  ],
  skipped: [
    'Skipped. Until you set a provider, Aielia will try the "proxy" backend (needs',
    '@buildaharness/proxy running on :8787). To set one up, quit and run Aielia again, or type these in this order:',
    '  /config set apiKey <your key>',
    '  /config set llmBackend <anthropic|openai|openrouter|deepseek>',
  ],
  noKey: (backend) => [
    'No working key entered, so nothing was saved. Run Aielia again to retry, or use',
    '/config set apiKey <key>  then  /config set llmBackend ' + backend,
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
  // A key saved without a provider is half a setup: nothing would use it, so the setup runs again.
  if (persisted.authToken !== undefined) return true
  for (const key of ['llmBackend', 'apiKey', 'authToken', 'proxyUrl'] as const) {
    if (overriddenKeys.has(key)) return true
  }
  return false
}

/** What to add under a failed reply when no model was ever chosen: retrying alone can never work. */
export function noModelHint(persisted: Partial<AssistantConfig>, overriddenKeys: ReadonlySet<keyof AssistantConfig>): string | undefined {
  if (persisted.llmBackend !== undefined) return undefined
  if (overriddenKeys.has('llmBackend') || overriddenKeys.has('proxyUrl')) return undefined
  return 'No model is set up yet. Quit and run Aielia again to choose one, or type /config set apiKey <key> and then /config set llmBackend <anthropic|openai|openrouter|deepseek>.'
}

/** True for the question that asks for a secret, whose answer must not be shown on screen. */
export function asksForKey(question: string): boolean {
  return question.startsWith('Paste your API key')
}

/** What the terminal writes while a key is typed: the question as it is, every typed character as `*`. */
export function maskTyped(question: string, written: string): string {
  const at = written.indexOf(question)
  const [head, typed] = at === -1 ? ['', written] : [written.slice(0, at + question.length), written.slice(at + question.length)]
  // Cursor movements and line breaks pass through; only printable text is replaced.
  return head + typed.replace(/\x1b\[[0-9;]*[A-Za-z]|[^\x00-\x1f\x7f]/g, (c) => (c.length > 1 ? c : '*'))
}

interface LineReader {
  question(question: string, onAnswer: (answer: string) => void): void
  close(): void
}

/** A terminal prompt over `readline` that shows `*` for a typed key. Both places that run setup use it. */
export function maskingPrompt(rl: LineReader, write: (text: string) => void): LineReader {
  // readline echoes through this one method, which is the only way to hide what is typed.
  const echo = rl as LineReader & { _writeToOutput?: (text: string) => void }
  return {
    question: (question, onAnswer) => {
      if (asksForKey(question)) echo._writeToOutput = (text) => write(maskTyped(question, text))
      else delete echo._writeToOutput
      rl.question(question, onAnswer)
    },
    close: () => rl.close(),
  }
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
