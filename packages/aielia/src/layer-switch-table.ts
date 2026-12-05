import { layerSettingsFromRows, type LayerGroup, type LayerRowData, type LayerSetting } from '@buildaharness/runtime'
import tableDesign from './config-table.design.json'

/**
 * The reasoning layers as data: one row per layer, in the order the listing shows them. The rows are `config.layers.rows` of
 * `config-table.design.json` (the shape a design's `config` section has; the app generator writes the same rows into `src/layers.ts`).
 * Each row is a feature switch for the shared `features` part (id, summary as description, default, flag as env, caution, locked) plus
 * what only this app says about a layer (group, cost, evidence, requires, followsLayer). `layer-settings.ts` turns the rows into
 * feature definitions.
 */

export type { LayerGroup, LayerSetting }

// The rows as typed settings is the runtime part `setting_table_rows` (layerSettingsFromRows).
export const LAYER_SETTINGS: readonly LayerSetting[] = layerSettingsFromRows(tableDesign.config.layers.rows as readonly LayerRowData[])
