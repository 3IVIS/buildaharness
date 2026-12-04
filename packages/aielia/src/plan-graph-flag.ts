/**
 * Pure logic backing the plan-graph visualization (read-only plan view on the CLI and desktop/web
 * surfaces) — see plans/plan_visualization_plan.html. Same pattern as goal-graph-flag.ts.
 *
 * Presentation only: the flag never changes a plan, the harness or any persisted state, so it is
 * deliberately NOT in LAYER_SETTINGS. 'disabled' (the default) leaves every surface byte-identical
 * to the behaviour before the feature existed (INV-43). `AssistantConfig.planGraphMode` stays out of
 * DEFAULT_CONFIG (undefined = "the package owns the default"), so consumers go through
 * `isPlanGraphEnabled` rather than comparing against a possibly-undefined value.
 */
import { modeReaders } from '@buildaharness/runtime'
import { MODE_FEATURES } from './mode-switch-table.js'

export type PlanGraphMode = 'enabled' | 'disabled'

const READERS = modeReaders<PlanGraphMode>(MODE_FEATURES.planGraphMode)

export const DEFAULT_PLAN_GRAPH_MODE: PlanGraphMode = READERS.default

export const isPlanGraphEnabled = READERS.enabled

/**
 * Shared by cli-config.ts (via `resolvePlanGraphMode`) and chat-ui's browser-config.ts (Vite's
 * `import.meta.env.VITE_ASSISTANT_PLAN_GRAPH`, which has no `process`). An unset or empty value
 * falls back silently; an unrecognized value falls back with a warning naming `varName`.
 */
export const normalizePlanGraphMode = READERS.normalize

export const resolvePlanGraphMode = READERS.resolve
