// A design's settings and layers as typed tables. The data (type, default, choices, variables, help; one row per layer) is the app's JSON; the code the
// data's `hooks` stand for is the app's functions. These functions join the two and check they agree.
import type { SettingDef } from './settings'

/** One setting as it is written in a design's `settings` section. */
export interface SettingData {
  type: SettingDef['type']
  default?: unknown
  choices?: readonly string[]
  choices_error?: string
  integer?: boolean
  secret?: boolean
  env?: string
  build_env?: string
  build_env_display_only?: boolean
  read_only?: string
  help?: string
  hooks?: readonly ('from_env' | 'format')[]
}

/** One setting: the data's fields, then the hook functions and the help a hook carries. A hook the data declares and the code lacks (or the reverse) throws. */
export function settingDefFromData(key: string, d: SettingData, hooksOf: Record<string, Pick<SettingDef, 'fromEnv' | 'format' | 'help'>>): SettingDef {
  const hooks = hooksOf[key] ?? {}
  const declared = new Set<string>(d.hooks ?? [])
  const missing = (['from_env', 'format'] as const).filter((h) => declared.has(h) !== Boolean(h === 'from_env' ? hooks.fromEnv : hooks.format))
  if (missing.length) throw new Error(`the design data and the hooks disagree about ${key}: ${missing.join(', ')}`)
  return {
    type: d.type,
    ...(d.choices ? { choices: d.choices } : {}),
    ...(d.choices_error ? { choicesError: d.choices_error } : {}),
    ...(d.default !== undefined ? { default: d.default } : {}),
    ...(d.integer ? { integer: true } : {}),
    ...(d.secret ? { secret: true } : {}),
    ...(d.env ? { env: d.env } : {}),
    ...(d.build_env ? { buildEnv: d.build_env } : {}),
    ...(d.build_env_display_only ? { buildEnvDisplayOnly: true } : {}),
    ...(d.read_only ? { readOnly: d.read_only } : {}),
    ...(d.help ? { help: d.help } : {}),
    ...(hooks.fromEnv ? { fromEnv: hooks.fromEnv } : {}),
    ...(hooks.format ? { format: hooks.format } : {}),
    ...(hooks.help ? { help: hooks.help } : {}),
  }
}

/** The whole table, in the data's order. */
export function settingTableFromData<K extends string>(data: Record<string, SettingData>, hooksOf: Record<string, Pick<SettingDef, 'fromEnv' | 'format' | 'help'>>): Record<K, SettingDef> {
  return Object.fromEntries(Object.entries(data).map(([key, d]) => [key, settingDefFromData(key, d, hooksOf)])) as Record<K, SettingDef>
}

export type LayerGroup = 'escalation' | 'behaviour' | 'opt_in' | 'floor'

/** One reasoning layer as the app reads it. */
export interface LayerSetting {
  id: string
  group: LayerGroup
  /** The env flag that carries the choice; absent for locked layers. */
  flag?: string
  defaultOn: boolean
  summary: string
  cost: string
  evidence: string
  /** What switching it off gives up; set on floor layers a user may still switch off. */
  caution?: string
  /** A layer with no gate of its own: it is on exactly when this layer is. */
  followsLayer?: string
  /** Layers this one does nothing without. */
  requires?: readonly string[]
}

/** One layer row as it is written in a design's `config.layers.rows`. */
export interface LayerRowData {
  id: string
  group: LayerGroup
  flag?: string
  default_on: boolean
  summary: string
  cost: string
  evidence: string
  caution?: string
  follows?: string
  requires?: readonly string[]
}

/** The rows as typed layer settings, optional fields only when present. */
export function layerSettingsFromRows(rows: readonly LayerRowData[]): LayerSetting[] {
  return rows.map((r) => ({
    id: r.id,
    group: r.group,
    ...(r.flag ? { flag: r.flag } : {}),
    defaultOn: r.default_on,
    summary: r.summary,
    cost: r.cost,
    evidence: r.evidence,
    ...(r.caution ? { caution: r.caution } : {}),
    ...(r.follows ? { followsLayer: r.follows } : {}),
    ...(r.requires ? { requires: r.requires } : {}),
  }))
}

/** A surface an advisor suggestion may change: one layer's on/off flag. */
export interface LayerSurface<Id extends string> {
  id: string
  class: 'I'
  slot: string
  scope: readonly string[]
  valueSchema: { kind: 'boolean' }
  beacon: { kind: 'layer_fired'; layerId: Id }
  safetyRelevant: boolean
  feedsCorrectionSignal: boolean
  layerId: Id
}

/** The flag surfaces of the layers an advisor may name: floor layers, flagless layers and ids outside the advisor set are skipped. */
export function advisorLayerSurfaces<Id extends string>(
  layers: readonly LayerSetting[],
  advisor: { isId: (id: string) => id is Id; safetyRelevant: ReadonlySet<string>; feedsCorrection: ReadonlySet<string> },
): LayerSurface<Id>[] {
  return layers.flatMap((l): LayerSurface<Id>[] => {
    if (l.group === 'floor' || !l.flag || !advisor.isId(l.id)) return []
    return [{
      id: `layer:${l.id}`,
      class: 'I',
      slot: l.flag,
      scope: ['layer_flag'],
      valueSchema: { kind: 'boolean' },
      beacon: { kind: 'layer_fired', layerId: l.id },
      safetyRelevant: advisor.safetyRelevant.has(l.id),
      feedsCorrectionSignal: advisor.feedsCorrection.has(l.id),
      layerId: l.id,
    }]
  })
}
