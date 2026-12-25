import { describe, it, expect, vi } from 'vitest'
import { MODE_FEATURES } from './mode-switch-table.js'
import { DEFAULT_AMBIGUITY_GUARD_MODE } from './ambiguity-guard-flag.js'
import { DEFAULT_ASK_MODE } from './ask-mode-flag.js'
import { DEFAULT_GOAL_GRAPH_MODE } from './goal-graph-flag.js'
import { DEFAULT_GOAL_GRAPH_SUGGEST_MODE } from './goal-graph-suggest-flag.js'
import { DEFAULT_LAYER_POLICY_MODE } from './layer-policy-flag.js'
import { DEFAULT_ONE_LOOP_MODE } from './one-loop-flag.js'
import { DEFAULT_PLAN_GRAPH_MODE } from './plan-graph-flag.js'
import { DEFAULT_PLAN_MODE } from './plan-mode-flag.js'
import { DEFAULT_TUI_MODE } from './tui-mode-flag.js'
import { DEFAULT_UPDATE_CHECK_MODE } from './update-check-flag.js'
import { modeFromEnv } from '@buildaharness/runtime'
import { ENV_KEYS } from './config-keys.js'

describe('mode switch table', () => {
  it('has the defaults the readers export', () => {
    const d = (k: keyof typeof MODE_FEATURES) => MODE_FEATURES[k].default
    expect(d('ambiguityGuardMode')).toBe(DEFAULT_AMBIGUITY_GUARD_MODE)
    expect(d('askMode')).toBe(DEFAULT_ASK_MODE)
    expect(d('goalGraphMode')).toBe(DEFAULT_GOAL_GRAPH_MODE)
    expect(d('goalGraphSuggestMode')).toBe(DEFAULT_GOAL_GRAPH_SUGGEST_MODE)
    expect(d('layerPolicyMode')).toBe(DEFAULT_LAYER_POLICY_MODE)
    expect(d('oneLoopMode')).toBe(DEFAULT_ONE_LOOP_MODE)
    expect(d('planGraphMode')).toBe(DEFAULT_PLAN_GRAPH_MODE)
    expect(d('planMode')).toBe(DEFAULT_PLAN_MODE)
    expect(d('tuiMode')).toBe(DEFAULT_TUI_MODE)
    expect(d('updateCheckMode')).toBe(DEFAULT_UPDATE_CHECK_MODE)
  })
  it('uses the variable the config keys name, when they name one', () => {
    let named = 0
    for (const [id, def] of Object.entries(MODE_FEATURES)) {
      const spec = ENV_KEYS.find((k) => k.key === id)
      if (spec?.cli) { expect(def.env).toBe(spec.cli); named++ }
    }
    expect(named).toBeGreaterThanOrEqual(7)
  })
  it('keeps the old reading: exact words only, no trimming, a warning and the default otherwise', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(modeFromEnv(MODE_FEATURES.planMode, 'gated')).toBe('gated')
    expect(modeFromEnv(MODE_FEATURES.planMode, ' gated')).toBe('legacy')
    expect(modeFromEnv(MODE_FEATURES.planMode, 'GATED')).toBe('legacy')
    expect(err).toHaveBeenCalledTimes(2)
    expect(String(err.mock.calls[0][0])).toBe('[warning] ASSISTANT_PLAN_MODE=" gated" is not "gated" or "legacy" — using the default (legacy).')
    expect(modeFromEnv(MODE_FEATURES.layerPolicyMode, 'x', 'V')).toBe(DEFAULT_LAYER_POLICY_MODE)
    expect(String(err.mock.calls[2][0])).toBe('[warning] V="x" is not "static", "shadow" or "adaptive" — using the default (static).')
    err.mockRestore()
  })
})
