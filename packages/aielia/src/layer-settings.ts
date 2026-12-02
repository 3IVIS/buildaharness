/**
 * The user-facing on/off surface for reasoning layers, shared by the CLI (`/layers`) and the desktop/browser
 * Settings screen. It is a thin layer over the existing `AUDIT_*` env flags, which every layer already reads in
 * exactly one place: `applyLayerSettings` writes the persisted `config.layers` choices into an env object, so no
 * layer needed a second code path. An env value the operator set themselves always wins and renders as pinned,
 * the same precedence `explicitEnvOverride` already gives it.
 *
 * Floor layers: control state, tool policy and verification each have a gate flag and may be switched off (they carry
 * a `caution`). Approval staging is locked on purpose, and diagnostics and template hypotheses have no effect of their own
 * (they only feed the control state), so they follow `control_state`.
 */

import { resolveFeatures, type FeatureDef } from '@buildaharness/runtime'
import { LAYER_SETTINGS, type LayerGroup, type LayerSetting } from './layer-switch-table.js'

export { LAYER_SETTINGS }
export type { LayerGroup, LayerSetting }

/**
 * The rows as definitions for the shared `features` part. `requires` is left out on purpose: here a layer whose requirement is
 * off keeps its value and is only reported (`layerWarnings`), whereas the part would read it as its default.
 * A follower has no definition of its own: it is on exactly when its leader is.
 */
const FEATURE_DEFS: ReadonlyMap<string, FeatureDef> = new Map(
  LAYER_SETTINGS.filter((l) => !l.followsLayer).map((l): [string, FeatureDef] => [
    l.id,
    { id: l.id, description: l.summary, kind: 'switch', default: l.defaultOn, who: 'user', ...(l.flag ? { env: l.flag } : { locked: true }), ...(l.caution ? { caution: l.caution } : {}) },
  ]),
)

export type LayerChoices = Readonly<Record<string, boolean>>

export function findLayer(id: string): LayerSetting | undefined {
  return LAYER_SETTINGS.find((l) => l.id === id)
}

/** The layers that have no switch of their own and are on exactly when `leader` is. */
export function followersOf(leader: LayerSetting): LayerSetting[] {
  return LAYER_SETTINGS.filter((l) => l.followsLayer === leader.id)
}

/** The layers `layer` needs that are currently off. Empty when `layer` is off itself: nothing is lost then. */
export function unmetRequirements(layer: LayerSetting, choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): LayerSetting[] {
  if (!layer.requires || !effectiveState(layer, choices, pinned, env)) return []
  return layer.requires.flatMap((id) => {
    const need = findLayer(id)
    return need && !effectiveState(need, choices, pinned, env) ? [need] : []
  })
}

/** One line per switched-on layer that has no effect because a layer it needs is off. */
export function layerWarnings(choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): string[] {
  return LAYER_SETTINGS.flatMap((l) => {
    const unmet = unmetRequirements(l, choices, pinned, env)
    return unmet.length === 0 ? [] : [`"${l.id}" is on but does nothing while ${unmet.map((u) => `"${u.id}"`).join(' and ')} ${unmet.length === 1 ? 'is' : 'are'} off.`]
  })
}

/** The layers a user may change: everything except the locked floor. */
export function isToggleable(layer: LayerSetting): boolean {
  return layer.flag !== undefined
}

type Env = Record<string, string | undefined>

/** Per env object: the value this module last wrote for each flag, so a re-apply can tell its own writes from the operator's. */
const written = new WeakMap<Env, Map<string, string>>()

export interface AppliedLayers {
  /** Layer ids whose env flag was set outside this module (shell env / build var), so the saved choice is ignored. */
  pinned: Set<string>
}

/**
 * Makes `env` reflect `choices`. Idempotent: a layer no longer in `choices` is restored to unset, and a flag that
 * holds a value this module did not write is left alone and reported as pinned. Unknown ids and locked layers are ignored.
 */
export function applyLayerSettings(choices: LayerChoices | undefined, env: Env): AppliedLayers {
  const mine = written.get(env) ?? new Map<string, string>()
  written.set(env, mine)
  const pinned = new Set<string>()
  for (const layer of LAYER_SETTINGS) {
    if (!layer.flag) continue
    const current = env[layer.flag]
    const ours = mine.get(layer.flag)
    if (current !== undefined && current !== '' && current !== ours) {
      pinned.add(layer.id)
      continue
    }
    const choice = choices?.[layer.id]
    if (choice === undefined) {
      if (ours !== undefined) { delete env[layer.flag]; mine.delete(layer.flag) }
      continue
    }
    const value = choice ? '1' : '0'
    env[layer.flag] = value
    mine.set(layer.flag, value)
  }
  return { pinned }
}

/** What a layer will do right now: the saved choice, else its default; a pinned layer reports its env value. */
export function effectiveState(layer: LayerSetting, choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): boolean {
  if (layer.followsLayer) {
    const leader = findLayer(layer.followsLayer)
    return leader ? effectiveState(leader, choices, pinned, env) : true
  }
  const def = FEATURE_DEFS.get(layer.id)
  if (!layer.flag || !def) return true
  // A pinned layer reads its env value the way it always has here: anything but an off word is on ("enabled", "banana").
  // The part only understands on/off words and holds the rest off, so the pin is handed over already normalised.
  const pin = pinned.has(layer.id) ? (!['0', 'false', 'off', 'no', 'disabled'].includes(String(env[layer.flag] ?? '').trim().toLowerCase()) ? '1' : '0') : undefined
  const state = resolveFeatures([def], choices ?? {}, { [layer.flag]: pin })[0]
  return state.value === true
}

/** Returns the choices after setting one layer; throws on an unknown or locked id so a typo never silently persists. */
export function withLayerChoice(choices: LayerChoices | undefined, id: string, on: boolean | undefined): Record<string, boolean> {
  const layer = findLayer(id)
  if (!layer) throw new LayerSettingError(`Unknown layer "${id}". Run /layers to see the list.`)
  if (layer.followsLayer) throw new LayerSettingError(`"${id}" has no switch of its own; it follows "${layer.followsLayer}".`)
  if (!isToggleable(layer)) throw new LayerSettingError(`"${id}" is locked: ${layer.caution ?? 'it cannot be switched off.'}`)
  const next = { ...(choices ?? {}) }
  if (on === undefined) delete next[id]
  else next[id] = on
  return next
}

export class LayerSettingError extends Error {}

/** Drops anything in a persisted value that is not a known toggleable layer with a boolean, so a stale or hand-edited file can't smuggle junk in. */
export function sanitizeLayerChoices(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (typeof raw !== 'object' || raw === null) return out
  for (const [id, value] of Object.entries(raw)) {
    const layer = findLayer(id)
    if (layer && isToggleable(layer) && typeof value === 'boolean') out[id] = value
  }
  return out
}

export function formatLayerListing(choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): string {
  const sections: [LayerGroup, string][] = [
    ['escalation', 'Checks, on by default (switch off to save cost)'],
    ['behaviour', 'Other behaviours, on by default'],
    ['opt_in', 'Off by default (switch on to try)'],
    ['floor', 'Safety floor (on by default; read the caution before switching off)'],
  ]
  const lines: string[] = []
  for (const [group, title] of sections) {
    lines.push(title)
    for (const layer of LAYER_SETTINGS.filter((l) => l.group === group)) {
      const on = effectiveState(layer, choices, pinned, env)
      const mark = layer.followsLayer ? (on ? 'on*' : 'off*') : !isToggleable(layer) ? 'locked' : on ? 'on ' : 'off'
      const note = pinned.has(layer.id) ? `  (pinned by ${layer.flag})` : choices?.[layer.id] !== undefined ? '  (changed)' : ''
      lines.push(`  ${layer.id.padEnd(24)} ${mark.padEnd(6)} ${layer.summary}${note}`)
      lines.push(`  ${''.padEnd(24)} ${''.padEnd(6)} cost: ${layer.cost}; evidence: ${layer.evidence}`)
      const unmet = unmetRequirements(layer, choices, pinned, env)
      if (unmet.length > 0) lines.push(`  ${''.padEnd(24)} ${''.padEnd(6)} needs: ${unmet.map((u) => u.id).join(', ')} (off), so this has no effect`)
      if (layer.caution) lines.push(`  ${''.padEnd(24)} ${''.padEnd(6)} caution: ${layer.caution}`)
    }
    lines.push('')
  }
  lines.push('* follows control_state (no switch of its own)')
  lines.push('Change with: /layers on <id> | /layers off <id> | /layers reset [id]  (bare /layers shows what fired last turn)')
  return lines.join('\n')
}
