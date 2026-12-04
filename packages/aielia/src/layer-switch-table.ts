import tableDesign from './config-table.design.json'

/**
 * The reasoning layers as data: one row per layer, in the order the listing shows them. The rows are `config.layers.rows` of
 * `config-table.design.json` (the shape a design's `config` section has; the app generator writes the same rows into `src/layers.ts`).
 * Each row is a feature switch for the shared `features` part (id, summary as description, default, flag as env, caution, locked) plus
 * what only this app says about a layer (group, cost, evidence, requires, followsLayer). `layer-settings.ts` turns the rows into
 * feature definitions.
 */

export type LayerGroup = 'escalation' | 'behaviour' | 'opt_in' | 'floor'

export interface LayerSetting {
  id: string
  group: LayerGroup
  /** The env flag that carries the choice; absent for locked layers. */
  flag?: string
  /** What the layer does when the user hasn't chosen. */
  defaultOn: boolean
  summary: string
  /** Rough extra cost when it fires, in plain words. */
  cost: string
  /** What the audit found, in plain words — the record, not a promise. */
  evidence: string
  /** What switching it off gives up; set on floor layers a user may still switch off. */
  caution?: string
  /** A layer with no gate of its own: it is on exactly when this layer is. */
  followsLayer?: string
  /** Layers this one does nothing without. Switching it on while one of them is off is allowed but reported. */
  requires?: readonly string[]
}

interface LayerRowData {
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

export const LAYER_SETTINGS: readonly LayerSetting[] = (tableDesign.config.layers.rows as readonly LayerRowData[]).map((r) => ({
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
