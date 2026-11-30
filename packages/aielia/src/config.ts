/**
 * Shared configuration shape for PersonalAssistant, used identically by the CLI, plain-browser
 * chat-ui, and Tauri desktop front ends. Each surface supplies its own ConfigStore (a thin
 * persistence backend — see node-config-store.ts / browser-config-store.ts / tauri-config-store.ts)
 * plus its own "overrides" (env vars for the CLI, VITE_* build-time vars for chat-ui); resolveConfig
 * applies one shared precedence rule so all three surfaces agree on what a given set of inputs means.
 */

import type { OneLoopMode } from './one-loop-flag.js'
import type { AskMode } from './ask-mode-flag.js'
import type { AmbiguityGuardMode } from './ambiguity-guard-flag.js'
import type { PlanRolloutMode } from './plan-mode-flag.js'
import type { TuiMode } from './tui-mode-flag.js'
import type { UpdateCheckMode } from './update-check-flag.js'
import type { GoalGraphMode } from './goal-graph-flag.js'
import type { PlanGraphMode } from './plan-graph-flag.js'
import type { LayerPolicyMode } from './layer-policy-flag.js'
import type { GoalGraphSuggestMode } from './goal-graph-suggest-flag.js'
import type { MemoryWriteMode } from './memory-governance.js'

export interface AssistantConfig {
  llmBackend: 'proxy' | 'claude-cli' | 'anthropic' | 'openai' | 'openrouter' | 'deepseek'
  proxyUrl: string
  authToken: string
  /**
   * API key for the three direct-to-provider backends (anthropic/openai/openrouter) — one
   * generic field reused across all three, mirroring authToken already being a single field
   * for the proxy's bearer token rather than one field per possible deployment. Switching
   * backends means re-entering the key, an accepted simplification consistent with this
   * app's "keep config flat" convention.
   *
   * Stored at the same (low) trust boundary as authToken/braveApiKey — plaintext, not an OS
   * keychain. Unlike those two, this is a *real* provider key, not a self-hosted proxy token,
   * so the risk of a leaked config file is materially bigger; SettingsScreen must warn about
   * this plainly next to the input (see dangerouslySkipPermissions' warning callout).
   */
  apiKey?: string
  model?: string
  enableWeb: boolean
  /** Required whenever enableWeb is true — Brave Search is the only backend (see validateConfig). */
  braveApiKey?: string
  /**
   * Which HTTP path web_search/fetch_url take in a plain browser tab (desktop always ignores
   * this and uses the Tauri path — see chat-ui's createWebTools). 'direct' (default) is today's
   * behavior: Brave and the target URL are called straight from the browser, which fails with a
   * CORS error for most real targets (see createWebTools's doc comment) — kept as
   * the default so a fresh browser install never silently starts sending traffic through a proxy
   * that isn't configured. 'proxy' routes both tools through `${proxyUrl}/web/search`,
   * `/web/fetch`, and `/web/grant` (see the internal plan) using the
   * same `authToken` already wired for `/llm/chat`.
   */
  webBackend: 'direct' | 'proxy'
  enableShell: boolean
  shellTimeoutMs?: number
  /**
   * Node-level network containment for an approved run_shell_command execution (Decision 6,
   * the internal plan Phase 4 step 2): the spawned command's
   * HTTP(S)_PROXY env vars are forced to point at a loopback-only proxy (see
   * network-containment.ts) that only relays a CONNECT/request whose target host matches an
   * entry here (exact match or subdomain). Undefined/empty denies all network access from an
   * approved shell command — the safe default, since no host is a legitimate target until the
   * user opts one in. This is a Node-level restriction, not an OS sandbox — see the plan's
   * Decision 6 for why that tradeoff was chosen (identical across CLI/desktop, no new
   * dependency) over real OS-native sandboxing or a container-per-command.
   */
  shellNetworkAllowlist?: string[]
  workspaceRoot?: string
  /**
   * When true, `turn()` gives the model a real `send_email` tool — every call staged for
   * approval exactly like `write_file` (adoption plan F2). Off by default: no send tool exists
   * unless a transport is also configured below. The model can only ever propose a message.
   */
  enableEmail: boolean
  /** Which transport delivers an approved email. `resend` needs `resendApiKey`; `smtp` needs `smtpHost`/`smtpPort` (+ `smtpUser`/`smtpPass` if the server requires auth). */
  emailProvider?: 'resend' | 'smtp'
  /** The sender address an approved email is delivered as. Required whenever `enableEmail` is set — the model never chooses it. */
  emailFrom?: string
  /**
   * Resend API key (https://resend.com). Stored at the same low trust boundary as `apiKey` /
   * `braveApiKey` — plaintext in config.json, not an OS keychain; SettingsScreen warns next to
   * the input the same way it does for `apiKey`.
   */
  resendApiKey?: string
  smtpHost?: string
  smtpPort?: number
  smtpUser?: string
  /** SMTP password — same plaintext-in-config trust boundary as `resendApiKey` / `apiKey`. */
  smtpPass?: string
  /**
   * Equivalent of Claude Code's own --dangerously-skip-permissions: when true, both approval
   * gates PersonalAssistant otherwise always enforces — the message-level risk gate
   * (risk-classifier.ts) and write_file/run_shell_command's per-call staging (file-tools.ts/
   * shell-tools.ts) — execute immediately instead of returning `needs_approval`. The
   * sandboxing itself (workspace-root path validation, SSRF guard, shell env allowlist,
   * output truncation, timeout) is unaffected — this only skips asking, never the underlying
   * safety limits. Off by default; named to match Claude Code's own flag so it reads as
   * exactly as dangerous as it is.
   */
  dangerouslySkipPermissions: boolean
  /**
   * Session-scoped spend ceilings, enforced (not just reported) before each new turn starts —
   * see spend-cap.ts. Undefined (the default) preserves today's unbounded behavior; this is an
   * opt-in safety rail on top of what /cost already computes, not a new default constraint.
   */
  sessionCostLimitUsd?: number
  /** Secondary ceiling on completed turns this session — see SpendCapConfig's doc comment in spend-cap.ts for why this counts turns, not raw internal LLM calls. */
  sessionCallLimit?: number
  /** M1: character budget for the per-turn facts block under `AUDIT_MEMORY_BUDGETED_RENDER`. Undefined = DEFAULT_MEMORY_BUDGET_CHARS (memory-service.ts). */
  memoryBudgetChars?: number
  /** M6: where model-originated memory writes may land — `auto` | `staged` (default) | `user_only`; see memory-governance.ts. */
  memoryWriteMode?: MemoryWriteMode
  /**
   * R5 of the internal plan — the rollout flag for the harness-driven
   * one-loop proposer (see one-loop-flag.ts's doc comment for the full rationale). Undefined (the
   * default, for the whole rollout window) means PersonalAssistant falls back to
   * DEFAULT_ONE_LOOP_MODE ('disabled') — today's behavior, byte-for-byte. This is the shared
   * config seam every surface reads it through: the CLI resolves it from `ASSISTANT_ONE_LOOP`
   * (cli-config.ts's envOverridesFromProcessEnv), chat-ui and the Tauri desktop build from the
   * build-time `VITE_ASSISTANT_ONE_LOOP` (browser-config.ts's envOverridesFromImportMetaEnv), and
   * all three from a persisted `oneLoopMode` if one has been set. Kept out of DEFAULT_CONFIG so an
   * unset value stays undefined and PersonalAssistant owns the default, matching every other
   * optional field here.
   */
  oneLoopMode?: OneLoopMode
  /**
   * Q2 of the internal plan — the global-flag control point (tier 1 of
   * INV-29's three-tier resolution) for the batched-questions ask-question mechanism. Undefined
   * (the default, for the whole rollout window) means PersonalAssistant falls back to
   * `DEFAULT_ASK_MODE` ('disabled') — today's behavior, byte-for-byte: a structured-question
   * escalation stays on the plain `escalated`/`reply: null` path. Mirrors `oneLoopMode`'s exact
   * chain: env override (`ASSISTANT_ASK_MODE`, cli-config.ts), build-time override
   * (`VITE_ASSISTANT_ASK_MODE`, chat-ui's browser-config.ts), and a package-owned default kept
   * out of DEFAULT_CONFIG so an unset value stays undefined.
   */
  askMode?: AskMode
  /**
   * P11 of the internal plan — the rollout flag for P1-P8's plan-mode
   * behavior change (see plan-mode-flag.ts's doc comment for the full rationale). Undefined (the
   * default, for the whole rollout window) means PersonalAssistant falls back to
   * `DEFAULT_PLAN_MODE` ('legacy') — P3's auto-trigger never fires, so a turn never auto-enters
   * the exclusive drafting+approval loop. Mirrors `oneLoopMode`/`askMode`'s exact chain: env
   * override (`ASSISTANT_PLAN_MODE`, cli-config.ts), build-time override
   * (`VITE_ASSISTANT_PLAN_MODE`, chat-ui's browser-config.ts), and a package-owned default kept
   * out of DEFAULT_CONFIG so an unset value stays undefined.
   */
  planMode?: PlanRolloutMode
  /** AL3a — ask a clarifying question before staging an under-specified consequential request. See ambiguity-guard-flag.ts. Undefined = 'disabled'. */
  ambiguityGuardMode?: AmbiguityGuardMode
  /**
   * Phase 4 of the internal plan — the rollout flag for the
   * Ink-driven pinned-bottom-input interactive shell (tui-app.ts's runTuiApp()). Undefined (the
   * default, for this plan's whole rollout window) means cli.ts's main() falls back to
   * DEFAULT_TUI_MODE ('enabled'); 'disabled' is the plain readline-based REPL. Mirrors
   * oneLoopMode/askMode/planMode's exact chain: env override (ASSISTANT_TUI, cli-config.ts) and
   * a package-owned default kept out of DEFAULT_CONFIG so an unset value stays undefined. Unlike
   * those three, this has no chat-ui/desktop build-time counterpart — there's no terminal to pin
   * input to in a browser tab, so this is a CLI-only flag. Even when 'enabled', main() only
   * launches the Ink shell when stdout/stdin are both a real TTY (see cli.ts) — piped/scripted
   * input always takes the readline path regardless of this setting.
   */
  tuiMode?: TuiMode
  /**
   * Opt-out for the CLI's passive, 24h-throttled update check (self-update.ts's
   * `checkForUpdate()` — one plain GET of myaielia.com's `aielia-latest.json`). Undefined means
   * enabled; 'disabled' (env `ASSISTANT_UPDATE_CHECK`, cli-config.ts) silences only the passive
   * check, never the explicit `aielia update` command. CLI-only, like `tuiMode`.
   */
  updateCheck?: UpdateCheckMode
  /** Colour theme of the chat-ui/desktop window: 'system' (default, follows the OS), 'dark' or 'light'. The CLI ignores it. */
  theme?: 'system' | 'dark' | 'light'
  /**
   * The project label newly captured project-scoped facts are tagged with, and the one
   * project-scoped facts are filtered against when building a turn's context (see
   * memory-service.ts's `loadFacts`/`recordFacts` and fact-extraction.ts's `UserFact.project`).
   * Undefined (the default) means "derive it from `workspaceRoot` instead" — set this only when
   * the user is explicitly talking about a project other than the one they're currently `cd`'d
   * into. `/project [name]` is sugar over `/config set activeProject <name>` /
   * `/config reset activeProject`, mirroring `/model`'s relationship to `/config set model`.
   */
  activeProject?: string
  /**
   * Phase 8 of plans/hierarchical_goal_tree_and_steering_plan.html — the shared config seam for
   * the hierarchical goal-tree mechanism's Tier 0/1 gate (R1's mid-task steering, R4's scope×
   * urgency classifier). Undefined (the default, for the whole rollout window) means every
   * surface falls back to `DEFAULT_GOAL_GRAPH_MODE` ('enabled', on by default since 2026-09-23; 'disabled' restores the old queue-behind-the-turn behavior byte-for-byte)
   * (INV-43). Mirrors `oneLoopMode`/`askMode`/`planMode`'s exact chain: env override
   * (`ASSISTANT_GOAL_GRAPH`, cli-config.ts), build-time override (`VITE_ASSISTANT_GOAL_GRAPH`,
   * chat-ui's browser-config.ts), and a package-owned default kept out of DEFAULT_CONFIG so an
   * unset value stays undefined. Before this phase, cli.ts/App.tsx read this straight off
   * process.env/import.meta.env instead of through this field — see goal-graph-flag.ts's doc
   * comment for why that was deliberate up to now.
   */
  goalGraphMode?: GoalGraphMode
  /**
   * Read-only plan-graph view (plans/plan_visualization_plan.html). 'disabled' (the package default,
   * kept out of DEFAULT_CONFIG like goalGraphMode) leaves every surface byte-identical to before.
   * Presentation only — never added to LAYER_SETTINGS.
   */
  planGraphMode?: PlanGraphMode
  /** Where the surface reads advisor instruction fragments from at session start (a file path on the CLI). Empty by default: no fragments. The loader is platform plumbing; the shared code takes the loaded set. */
  instructionFragmentsPath?: string
  /**
   * AL7b of plans/adaptive_layer_selection_plan.html — 'static' (default; also the kill switch) |
   * 'shadow' (record what adaptive would decide, execute static) | 'adaptive'. Undefined falls back
   * to `DEFAULT_LAYER_POLICY_MODE`. Chain: `ASSISTANT_LAYER_POLICY`, `VITE_ASSISTANT_LAYER_POLICY`,
   * `/config set layerPolicyMode`; consumed via `isAdaptivePolicyEnabled()`.
   */
  layerPolicyMode?: LayerPolicyMode
  /**
   * Phase 8 — the same shared config seam as `goalGraphMode` above, for the next-step proposer's
   * (Tier 1.5) independent gate (Q8: a regression there shouldn't block Tier 0/1). Undefined
   * falls back to `DEFAULT_GOAL_GRAPH_SUGGEST_MODE` ('disabled'). Same env/build-time/`/config
   * set` chain, via `ASSISTANT_GOAL_GRAPH_SUGGEST`/`VITE_ASSISTANT_GOAL_GRAPH_SUGGEST`.
   */
  goalGraphSuggestMode?: GoalGraphSuggestMode
  /**
   * Per-layer on/off choices for the reasoning layers (layer-settings.ts's LAYER_SETTINGS), keyed by layer id. An absent id means
   * "the layer's own default". Applied onto the layers' `AUDIT_*` env flags by `applyLayerSettings`; a flag already set in the real
   * environment wins and renders pinned. Edited with the CLI's `/layers` and the Settings screen's Layers section, not `/config set`.
   */
  layers?: Record<string, boolean>
  /** Trial: review mail (catch-up) as a flow of registered nodes instead of the built-in loop. Off by default while the two are compared. */
  mailCatchUpFlow?: boolean
}

/** Every AssistantConfig key, in the order every surface's settings UI/listing renders them. */
export const CONFIG_KEYS: readonly (keyof AssistantConfig)[] = [
  'llmBackend',
  'proxyUrl',
  'authToken',
  'apiKey',
  'model',
  'enableWeb',
  'braveApiKey',
  'webBackend',
  'enableShell',
  'shellTimeoutMs',
  'shellNetworkAllowlist',
  'workspaceRoot',
  'enableEmail',
  'emailProvider',
  'emailFrom',
  'resendApiKey',
  'smtpHost',
  'smtpPort',
  'smtpUser',
  'smtpPass',
  'dangerouslySkipPermissions',
  'sessionCostLimitUsd',
  'sessionCallLimit',
  'memoryBudgetChars',
  'memoryWriteMode',
  'oneLoopMode',
  'askMode',
  'planMode',
  'ambiguityGuardMode',
  'tuiMode',
  'updateCheck',
  'theme',
  'activeProject',
  'goalGraphMode',
  'planGraphMode',
  'instructionFragmentsPath',
  'layerPolicyMode',
  'goalGraphSuggestMode',
  'layers',
  'mailCatchUpFlow',
]

/** Matches today's actual hardcoded defaults (proxy backend, web/shell off) — this plan changes nothing for a caller that never touches config. */
export const DEFAULT_CONFIG: AssistantConfig = {
  llmBackend: 'proxy',
  proxyUrl: 'http://localhost:8787',
  authToken: '',
  enableWeb: false,
  webBackend: 'direct',
  enableShell: false,
  enableEmail: false,
  dangerouslySkipPermissions: false,
}

/** A persistence backend for AssistantConfig — one implementation per surface (Node JSON file, localStorage, Tauri fs). */
export interface ConfigStore {
  load(): Promise<Partial<AssistantConfig>>
  /** Merges patch onto whatever is already persisted — never a blind overwrite of unrelated keys. */
  save(patch: Partial<AssistantConfig>): Promise<void>
}

export interface ResolvedConfig {
  config: AssistantConfig
  /** Keys whose value came from `overrides` (env var / build-time var) rather than persisted config or the default — these should render read-only in any settings UI. */
  overriddenKeys: Set<keyof AssistantConfig>
}

/**
 * Precedence: overrides > persisted > DEFAULT_CONFIG, applied key by key. A key present in
 * `overrides` but set to `undefined` is treated as absent — it must never shadow a persisted
 * value, which is what would happen if this just did `{ ...DEFAULT_CONFIG, ...persisted, ...overrides }`.
 */
export function resolveConfig(persisted: Partial<AssistantConfig> = {}, overrides: Partial<AssistantConfig> = {}): ResolvedConfig {
  const config = { ...DEFAULT_CONFIG }
  for (const key of Object.keys(persisted) as (keyof AssistantConfig)[]) {
    if (!CONFIG_KEYS.includes(key)) continue // a hand-edited file's "__proto__"/unknown key must not reach Object.assign (a "__proto__" value would replace config's prototype)
    const value = persisted[key]
    if (value !== undefined) Object.assign(config, { [key]: value })
  }

  const overriddenKeys = new Set<keyof AssistantConfig>()
  for (const key of Object.keys(overrides) as (keyof AssistantConfig)[]) {
    if (!CONFIG_KEYS.includes(key)) continue
    const value = overrides[key]
    if (value !== undefined) {
      Object.assign(config, { [key]: value })
      overriddenKeys.add(key)
    }
  }

  return { config, overriddenKeys }
}

/** Thrown by validateConfig instead of returning a falsy value, so callers can't accidentally persist a rejected patch. */
export class ConfigValidationError extends Error {}

/**
 * Validates a prospective patch against the config it would apply to (not just the patch in
 * isolation) — e.g. `{ enableWeb: true }` is valid if `braveApiKey` is already persisted from an
 * earlier `set`, and invalid if not. Callers (CLI's /config set, chat-ui's SettingsScreen) run
 * this before persisting, so a broken combination is rejected before it's ever written.
 */
const DIRECT_API_BACKENDS: ReadonlySet<AssistantConfig['llmBackend']> = new Set(['anthropic', 'openai', 'openrouter', 'deepseek'])

export function validateConfig(patch: Partial<AssistantConfig>, existing: AssistantConfig): void {
  const merged = { ...existing, ...patch }
  if (merged.enableWeb && !merged.braveApiKey) {
    throw new ConfigValidationError('enableWeb requires braveApiKey to be set (Brave Search is the only backend).')
  }
  if (DIRECT_API_BACKENDS.has(merged.llmBackend) && !merged.apiKey) {
    throw new ConfigValidationError(`llmBackend "${merged.llmBackend}" requires apiKey to be set.`)
  }
  if (merged.enableEmail) {
    if (!merged.emailFrom) {
      throw new ConfigValidationError('enableEmail requires emailFrom (the sender address) to be set.')
    }
    if (merged.emailProvider === 'resend' && !merged.resendApiKey) {
      throw new ConfigValidationError('emailProvider "resend" requires resendApiKey to be set.')
    }
    if (merged.emailProvider === 'smtp' && (!merged.smtpHost || !merged.smtpPort)) {
      throw new ConfigValidationError('emailProvider "smtp" requires smtpHost and smtpPort to be set.')
    }
    if (!merged.emailProvider) {
      throw new ConfigValidationError('enableEmail requires emailProvider ("resend" or "smtp") to be set.')
    }
  }
}
