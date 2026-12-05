// The user-facing on/off surface for an app's reasoning layers (or any set of checks that have one environment flag each), over rows of data.
// It sits on the flags the layers already read in one place: `applyLayerSettings` writes the saved choices into an environment object, so no
// layer needs a second code path; a value the operator set themselves always wins and shows as pinned. A layer whose flag is missing is locked;
// one that `followsLayer` has no switch and is on exactly when its leader is; `requires` is reported, never enforced. Shared part (parts.layer_switches).
import { resolveFeatures, type FeatureDef } from './features'

/** What the part reads of a row. An app's row type may carry more (it is passed through). */
export interface LayerRowBase {
  id: string
  group: string
  /** The environment flag that carries the choice; absent for a locked layer. */
  flag?: string
  /** What the layer does when the user has not chosen. */
  defaultOn: boolean
  summary: string
  cost: string
  evidence: string
  /** What switching it off gives up. */
  caution?: string
  followsLayer?: string
  requires?: readonly string[]
}

export type LayerChoices = Readonly<Record<string, boolean>>
type Env = Record<string, string | undefined>

export interface AppliedLayers {
  /** Ids whose flag was set outside this module, so the saved choice is ignored. */
  pinned: Set<string>
}

/** A refused change: an unknown, locked or following layer. `message` is for the user. */
export class LayerSettingError extends Error {}

export interface LayerSwitchesOptions<R extends LayerRowBase> {
  /** The groups in listing order, each with its heading. */
  sections: readonly (readonly [R['group'], string])[]
  /** Lines after the groups (a legend, how to change a layer). */
  footer: readonly string[]
  /** What an unknown id's message points to ("Run /layers to see the list."). */
  listHint: string
}

export interface LayerSwitches<R extends LayerRowBase> {
  rows: readonly R[]
  findLayer(id: string): R | undefined
  followersOf(leader: R): R[]
  unmetRequirements(layer: R, choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): R[]
  layerWarnings(choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): string[]
  isToggleable(layer: R): boolean
  applyLayerSettings(choices: LayerChoices | undefined, env: Env): AppliedLayers
  effectiveState(layer: R, choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): boolean
  withLayerChoice(choices: LayerChoices | undefined, id: string, on: boolean | undefined): Record<string, boolean>
  sanitizeLayerChoices(raw: unknown): Record<string, boolean>
  formatLayerListing(choices: LayerChoices | undefined, pinned: ReadonlySet<string>, env: Env): string
}

const OFF_WORDS = ['0', 'false', 'off', 'no', 'disabled']
const pad = (text: string, width: number): string => text.padEnd(width)

export function createLayerSwitches<R extends LayerRowBase>(rows: readonly R[], options: LayerSwitchesOptions<R>): LayerSwitches<R> {
  // The rows as definitions for the `features` part. `requires` is left out on purpose: here a layer whose requirement is off keeps its value
  // and is only reported, whereas the part would read it as its default. A follower has no definition: it is on exactly when its leader is.
  const defs: ReadonlyMap<string, FeatureDef> = new Map(
    rows
      .filter((l) => !l.followsLayer)
      .map((l): [string, FeatureDef] => [
        l.id,
        { id: l.id, description: l.summary, kind: 'switch', default: l.defaultOn, who: 'user', ...(l.flag ? { env: l.flag } : { locked: true }), ...(l.caution ? { caution: l.caution } : {}) },
      ]),
  )
  // Per environment object: the value this module last wrote for each flag, so a re-apply tells its own writes from the operator's.
  const written = new WeakMap<Env, Map<string, string>>()

  const findLayer = (id: string): R | undefined => rows.find((l) => l.id === id)
  const isToggleable = (layer: R): boolean => layer.flag !== undefined

  const effectiveState: LayerSwitches<R>['effectiveState'] = (layer, choices, pinned, env) => {
    if (layer.followsLayer) {
      const leader = findLayer(layer.followsLayer)
      return leader ? effectiveState(leader, choices, pinned, env) : true
    }
    const def = defs.get(layer.id)
    if (!layer.flag || !def) return true
    // A pinned layer reads its value as it always has here: anything but an off word is on ("enabled", "banana"). The part understands only
    // on/off words and holds the rest off, so the pin is handed over already normalised.
    const pin = pinned.has(layer.id) ? (!OFF_WORDS.includes(String(env[layer.flag] ?? '').trim().toLowerCase()) ? '1' : '0') : undefined
    return resolveFeatures([def], choices ?? {}, { [layer.flag]: pin })[0].value === true
  }

  const unmetRequirements: LayerSwitches<R>['unmetRequirements'] = (layer, choices, pinned, env) => {
    if (!layer.requires || !effectiveState(layer, choices, pinned, env)) return []
    return layer.requires.flatMap((id) => {
      const need = findLayer(id)
      return need && !effectiveState(need, choices, pinned, env) ? [need] : []
    })
  }

  return {
    rows,
    findLayer,
    followersOf: (leader) => rows.filter((l) => l.followsLayer === leader.id),
    unmetRequirements,
    layerWarnings: (choices, pinned, env) =>
      rows.flatMap((l) => {
        const unmet = unmetRequirements(l, choices, pinned, env)
        return unmet.length === 0 ? [] : [`"${l.id}" is on but does nothing while ${unmet.map((u) => `"${u.id}"`).join(' and ')} ${unmet.length === 1 ? 'is' : 'are'} off.`]
      }),
    isToggleable,
    /**
     * Makes `env` reflect `choices`. Idempotent: a layer no longer in `choices` is restored to unset, and a flag that holds a value this
     * module did not write is left alone and reported as pinned. Unknown ids and locked layers are ignored.
     */
    applyLayerSettings(choices, env) {
      const mine = written.get(env) ?? new Map<string, string>()
      written.set(env, mine)
      const pinned = new Set<string>()
      for (const layer of rows) {
        if (!layer.flag) continue
        const current = env[layer.flag]
        const ours = mine.get(layer.flag)
        if (current !== undefined && current !== '' && current !== ours) {
          pinned.add(layer.id)
          continue
        }
        const choice = choices?.[layer.id]
        if (choice === undefined) {
          if (ours !== undefined) {
            delete env[layer.flag]
            mine.delete(layer.flag)
          }
          continue
        }
        const value = choice ? '1' : '0'
        env[layer.flag] = value
        mine.set(layer.flag, value)
      }
      return { pinned }
    },
    effectiveState,
    /** The choices after setting one layer; throws on an unknown or locked id so a typo never silently persists. */
    withLayerChoice(choices, id, on) {
      const layer = findLayer(id)
      if (!layer) throw new LayerSettingError(`Unknown layer "${id}". ${options.listHint}`)
      if (layer.followsLayer) throw new LayerSettingError(`"${id}" has no switch of its own; it follows "${layer.followsLayer}".`)
      if (!isToggleable(layer)) throw new LayerSettingError(`"${id}" is locked: ${layer.caution ?? 'it cannot be switched off.'}`)
      const next = { ...(choices ?? {}) }
      if (on === undefined) delete next[id]
      else next[id] = on
      return next
    },
    /** Drops anything in a persisted value that is not a known toggleable layer with a boolean, so a stale or hand-edited file cannot smuggle junk in. */
    sanitizeLayerChoices(raw) {
      const out: Record<string, boolean> = {}
      if (typeof raw !== 'object' || raw === null) return out
      for (const [id, value] of Object.entries(raw)) {
        const layer = findLayer(id)
        if (layer && isToggleable(layer) && typeof value === 'boolean') out[id] = value
      }
      return out
    },
    formatLayerListing(choices, pinned, env) {
      const lines: string[] = []
      for (const [group, title] of options.sections) {
        lines.push(title)
        for (const layer of rows.filter((l) => l.group === group)) {
          const on = effectiveState(layer, choices, pinned, env)
          const mark = layer.followsLayer ? (on ? 'on*' : 'off*') : !isToggleable(layer) ? 'locked' : on ? 'on ' : 'off'
          const note = pinned.has(layer.id) ? `  (pinned by ${layer.flag})` : choices?.[layer.id] !== undefined ? '  (changed)' : ''
          lines.push(`  ${pad(layer.id, 24)} ${pad(mark, 6)} ${layer.summary}${note}`)
          lines.push(`  ${pad('', 24)} ${pad('', 6)} cost: ${layer.cost}; evidence: ${layer.evidence}`)
          const unmet = unmetRequirements(layer, choices, pinned, env)
          if (unmet.length > 0) lines.push(`  ${pad('', 24)} ${pad('', 6)} needs: ${unmet.map((u) => u.id).join(', ')} (off), so this has no effect`)
          if (layer.caution) lines.push(`  ${pad('', 24)} ${pad('', 6)} caution: ${layer.caution}`)
        }
        lines.push('')
      }
      lines.push(...options.footer)
      return lines.join('\n')
    },
  }
}
