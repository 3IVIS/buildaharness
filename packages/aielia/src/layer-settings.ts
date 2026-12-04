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

import { createLayerSwitches, LayerSettingError, type AppliedLayers, type LayerChoices } from '@buildaharness/runtime'
import { LAYER_SETTINGS, type LayerGroup, type LayerSetting } from './layer-switch-table.js'

export { LAYER_SETTINGS, LayerSettingError }
export type { LayerGroup, LayerSetting, AppliedLayers, LayerChoices }

/** The rows of `layer-switch-table.ts` under the shared `layer_switches` part; the headings and the footer are this app's wording. */
const SWITCHES = createLayerSwitches<LayerSetting>(LAYER_SETTINGS, {
  sections: [
    ['escalation', 'Checks, on by default (switch off to save cost)'],
    ['behaviour', 'Other behaviours, on by default'],
    ['opt_in', 'Off by default (switch on to try)'],
    ['floor', 'Safety floor (on by default; read the caution before switching off)'],
  ],
  footer: ['* follows control_state (no switch of its own)', 'Change with: /layers on <id> | /layers off <id> | /layers reset [id]  (bare /layers shows what fired last turn)'],
  listHint: 'Run /layers to see the list.',
})

export const findLayer = SWITCHES.findLayer
/** The layers that have no switch of their own and are on exactly when `leader` is. */
export const followersOf = SWITCHES.followersOf
/** The layers `layer` needs that are currently off. Empty when `layer` is off itself: nothing is lost then. */
export const unmetRequirements = SWITCHES.unmetRequirements
/** One line per switched-on layer that has no effect because a layer it needs is off. */
export const layerWarnings = SWITCHES.layerWarnings
/** The layers a user may change: everything except the locked floor. */
export const isToggleable = SWITCHES.isToggleable
/**
 * Makes `env` reflect `choices`. Idempotent: a layer no longer in `choices` is restored to unset, and a flag that
 * holds a value this module did not write is left alone and reported as pinned. Unknown ids and locked layers are ignored.
 */
export const applyLayerSettings = SWITCHES.applyLayerSettings
/** What a layer will do right now: the saved choice, else its default; a pinned layer reports its env value. */
export const effectiveState = SWITCHES.effectiveState
/** Returns the choices after setting one layer; throws on an unknown or locked id so a typo never silently persists. */
export const withLayerChoice = SWITCHES.withLayerChoice
/** Drops anything in a persisted value that is not a known toggleable layer with a boolean, so a stale or hand-edited file can't smuggle junk in. */
export const sanitizeLayerChoices = SWITCHES.sanitizeLayerChoices
export const formatLayerListing = SWITCHES.formatLayerListing
