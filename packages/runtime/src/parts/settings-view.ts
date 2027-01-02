// The settings screen's view model: which connection options exist and how they read, whether a field is pinned by the environment, the patch a save sends
// (only what changed), a layer choice stored only when it differs from the layer's default, the usage table and the health list rows, and the "n of m on" state
// of a group of layers. Pure; the screen draws what these return.
import { messages } from '../i18n'
import { ANTHROPIC_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL, OPENROUTER_DEFAULT_MODEL, DEEPSEEK_DEFAULT_MODEL } from '../model-defaults'
import type { TokenUsage } from '../llm-client'

const english = {
  tokensInOut: '{input} in / {output} out tokens',
  noUsage: 'No usage yet this session.',
  lastTurn: 'Last turn',
  thisSession: 'This session',
  claudeCost: 'Cost is real usage from your Claude Code session — may read $0 on a Pro/Max subscription.',
  estimatedCost: 'Cost is an approximate estimate from a static pricing table, not real billing data.',
  tokens: 'Tokens',
  cost: 'Cost',
}
const t = messages('runtime.usage', english)

/** The model backends a user can be connected through. */
export type LlmBackendId = 'proxy' | 'claude-cli' | 'anthropic' | 'openai' | 'openrouter' | 'deepseek' | 'local'

export const LLM_BACKEND_LABEL: Record<LlmBackendId, string> = {
  proxy: 'Self-hosted proxy',
  'claude-cli': "Claude CLI (this device's claude session)",
  anthropic: 'Claude API (direct)',
  openai: 'OpenAI API (direct)',
  openrouter: 'OpenRouter API (direct)',
  deepseek: 'DeepSeek API (direct)',
  local: 'Local or other server',
}

/** Shown as the model input's placeholder, not written into the form: an empty field still falls through to each backend's own default. */
export const LLM_MODEL_PLACEHOLDER: Record<LlmBackendId, string> = {
  proxy: ANTHROPIC_DEFAULT_MODEL,
  'claude-cli': '(your Claude Code default)',
  anthropic: ANTHROPIC_DEFAULT_MODEL,
  openai: OPENAI_DEFAULT_MODEL,
  openrouter: OPENROUTER_DEFAULT_MODEL,
  deepseek: DEEPSEEK_DEFAULT_MODEL,
  local: 'the model name your server uses',
}

/** The backends where the user pastes in their own provider key. */
export const DIRECT_API_BACKENDS: ReadonlySet<LlmBackendId> = new Set<LlmBackendId>(['anthropic', 'openai', 'openrouter', 'deepseek'])

/** Shell command timeout used when none is set. */
export const DEFAULT_SHELL_TIMEOUT_MS = 30_000

/** A field the environment sets cannot be edited here. */
export function isSettingPinned<K>(overriddenKeys: ReadonlySet<K>, key: K): boolean {
  return overriddenKeys.has(key)
}

/** Only the keys that changed, so a pinned (disabled) field can never be touched by a save. */
export function settingsPatch<C extends object>(form: C, config: C, keys: readonly (keyof C)[]): Partial<C> {
  const patch: Partial<C> = {}
  for (const key of keys) {
    if (form[key] !== config[key]) Object.assign(patch, { [key]: form[key] })
  }
  return patch
}

/** The layer choices with one change applied: stored only when it differs from the layer's default, so "default" stays default if the default later changes. */
export function withLayerChoice(layers: Readonly<Record<string, boolean>> | undefined, id: string, on: boolean, defaultOn: boolean): Record<string, boolean> {
  const next = { ...(layers ?? {}) }
  if (on === defaultOn) delete next[id]
  else next[id] = on
  return next
}

/** Whether a layer is on: the user's choice, else its default. */
export function layerIsOn(layers: Readonly<Record<string, boolean>> | undefined, layer: { id: string; defaultOn: boolean }): boolean {
  return layers?.[layer.id] ?? layer.defaultOn
}

/** One group of layers as the screen opens it: how many are on and whether it needs attention (a choice made, a pin, or an unmet requirement). */
export function layerGroupState<L extends { id: string; defaultOn: boolean }>(
  layers: readonly L[], choices: Readonly<Record<string, boolean>> | undefined, pins: ReadonlySet<string>, unmetCount: (layer: L) => number,
): { on: number; total: number; needsAttention: boolean } {
  return {
    on: layers.filter((l) => layerIsOn(choices, l)).length,
    total: layers.length,
    needsAttention: layers.some((l) => choices?.[l.id] !== undefined || pins.has(l.id) || unmetCount(l) > 0),
  }
}

export interface UsageTableRow {
  label: string
  tokens: string
  cost: string
}

export type UsageTableView = { empty: true; text: string } | { empty: false; headers: [string, string, string]; rows: UsageTableRow[]; footnote?: string }

const usageTokens = (u: TokenUsage): string => t('tokensInOut', { input: u.inputTokens, output: u.outputTokens })
const usageCost = (u: TokenUsage): string => (u.costUsd !== undefined ? `~$${u.costUsd.toFixed(4)}` : '—')

/** Usage as a small table (tokens and estimated cost per row); the empty-state wording matches the `/cost` text so Settings and `/cost` never disagree. */
export function usageTableView(lastTurn: TokenUsage | undefined, session: TokenUsage, backend: string): UsageTableView {
  if (!lastTurn && session.inputTokens === 0 && session.outputTokens === 0) return { empty: true, text: t('noUsage') }
  const rows: UsageTableRow[] = []
  if (lastTurn) rows.push({ label: t('lastTurn'), tokens: usageTokens(lastTurn), cost: usageCost(lastTurn) })
  rows.push({ label: t('thisSession'), tokens: usageTokens(session), cost: usageCost(session) })
  const footnote =
    backend === 'claude-cli'
      ? t('claudeCost')
      : session.costUsd !== undefined
        ? t('estimatedCost')
        : undefined
  return { empty: false, headers: ['', t('tokens'), t('cost')], rows, ...(footnote ? { footnote } : {}) }
}

export interface HealthRowView {
  label: string
  ok: boolean
  icon: '✓' | '✗'
  text: string
}

/** The health list rows: a failed check shows its detail after the label. */
export function healthRowsView(checks: readonly { label: string; ok: boolean; detail?: string }[]): HealthRowView[] {
  return checks.map((c) => ({ label: c.label, ok: c.ok, icon: c.ok ? '✓' : '✗', text: `${c.label}${!c.ok && c.detail ? ` — ${c.detail}` : ''}` }))
}

/**
 * What a Save click does with the form: the patch of changed keys, then the app's own validation of it. `validate` gets the patch and whether it
 * touches one of `touchesFields` (fields whose rule needs the rest of the saved configuration checked too); it returns the message to show, or null
 * when the patch is valid. A validator that throws counts as the fallback message. Returns the patch to send, or the message.
 */
export function prepareSettingsSave<C extends object>(
  form: C,
  config: C,
  keys: readonly (keyof C)[],
  touchesFields: readonly (keyof C)[],
  validate: (patch: Partial<C>, touched: boolean) => string | null,
  fallbackMessage: string,
): { ok: true; patch: Partial<C> } | { ok: false; error: string } {
  const patch = settingsPatch(form, config, keys)
  const touched = touchesFields.some((k) => k in patch)
  try {
    const error = validate(patch, touched)
    return error === null ? { ok: true, patch } : { ok: false, error }
  } catch {
    return { ok: false, error: fallbackMessage }
  }
}
