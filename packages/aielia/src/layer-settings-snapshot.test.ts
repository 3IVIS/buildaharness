/**
 * Regression gate for the layer-settings table: what `applyLayerSettings` writes, which layers it reports pinned, and what
 * `effectiveState`, `layerWarnings`, `withLayerChoice`, `sanitizeLayerChoices` and `formatLayerListing` say, for sample choices
 * and operator environments. The snapshot file was generated from the implementation that held the table as code, before it
 * moved to the shared `features` part; it must not change when the table or the part changes.
 */
import { describe, it, expect } from 'vitest'
import { LAYER_SETTINGS, applyLayerSettings, effectiveState, withLayerChoice, layerWarnings, sanitizeLayerChoices, formatLayerListing, isToggleable, unmetRequirements, followersOf, LayerSettingError } from './layer-settings.js'

const ids = LAYER_SETTINGS.map((l) => l.id)
const flagOf = (id: string): string => LAYER_SETTINGS.find((l) => l.id === id)!.flag!

const choiceSets: Record<string, Record<string, boolean> | undefined> = {
  none: undefined,
  empty: {},
  allOn: Object.fromEntries(ids.map((i) => [i, true])),
  allOff: Object.fromEntries(ids.map((i) => [i, false])),
  mixed: { supervisor: false, decomposition_reframe: true, semantic_hypotheses: true, memory_audit_log: true, recall_tool: true, control_state: false },
  groundingNeedsVerification: { mandatory_verification: false, semantic_grounding: true },
  revisionNeedsReviewer: { reviewer_adversarial: false, reviewer_revision: true },
  recallNeedsDigest: { episodic_digest: false, recall_tool: true },
  consolidationNeedsAudit: { memory_consolidation: true },
  floorOff: { control_state: false, tool_policy: false, mandatory_verification: false },
  lockedAndFollowers: { approval_staging: false, diagnostics: false, hypothesis: false },
  unknownId: { nonsense: true, supervisor: true },
}

const envSets: Record<string, Record<string, string>> = {
  clean: {},
  pinnedOff: { [flagOf('supervisor')]: '0' },
  pinnedOn: { [flagOf('decomposition_reframe')]: '1' },
  pinnedWords: { [flagOf('failure_match')]: 'off', [flagOf('change_review')]: 'disabled', [flagOf('criterion_coverage')]: 'enabled', [flagOf('semantic_contradiction')]: 'No', [flagOf('injection_detection')]: ' FALSE ', [flagOf('reviewer_adversarial')]: 'banana' },
  emptyValue: { [flagOf('supervisor')]: '' },
  pinnedLeader: { [flagOf('control_state')]: '0' },
  pinnedRequirement: { [flagOf('mandatory_verification')]: '0' },
  unrelated: { SOMETHING_ELSE: 'x' },
}

describe('layer settings snapshot', () => {
  it('table: ids, order, groups, flags, defaults, requires, follows, cautions', () => {
    const rows = LAYER_SETTINGS.map((l) => ({ id: l.id, group: l.group, flag: l.flag ?? null, defaultOn: l.defaultOn, requires: l.requires ?? null, follows: l.followsLayer ?? null, caution: l.caution ?? null, summary: l.summary, cost: l.cost, evidence: l.evidence, toggleable: isToggleable(l), followers: followersOf(l).map((f) => f.id) }))
    expect(JSON.stringify(rows, null, 2)).toMatchFileSnapshot('./__snapshots__/layer-settings-table.snap.json')
  })

  it('apply, state, warnings, listing for every choice set and environment', () => {
    const out: Record<string, unknown> = {}
    for (const [cn, choices] of Object.entries(choiceSets)) {
      for (const [en, base] of Object.entries(envSets)) {
        const env: Record<string, string | undefined> = { ...base }
        const applied = applyLayerSettings(choices, env)
        out[`${cn}/${en}`] = {
          env: Object.fromEntries(Object.entries(env).sort()),
          pinned: [...applied.pinned].sort(),
          state: Object.fromEntries(LAYER_SETTINGS.map((l) => [l.id, effectiveState(l, choices, applied.pinned, env)])),
          unmet: Object.fromEntries(LAYER_SETTINGS.map((l) => [l.id, unmetRequirements(l, choices, applied.pinned, env).map((u) => u.id)]).filter(([, v]) => (v as string[]).length)),
          warnings: layerWarnings(choices, applied.pinned, env),
          ...(en === 'clean' || en === 'pinnedWords' ? { listing: formatLayerListing(choices, applied.pinned, env) } : {}),
        }
      }
    }
    expect(JSON.stringify(out, null, 2)).toMatchFileSnapshot('./__snapshots__/layer-settings-apply.snap.json')
  })

  it('re-apply sequences on one environment object', () => {
    const steps: (Record<string, boolean> | undefined)[] = [choiceSets.mixed, choiceSets.allOff, choiceSets.none, choiceSets.allOn, {}, choiceSets.floorOff]
    const log: unknown[] = []
    const env: Record<string, string | undefined> = { [flagOf('failure_match')]: 'operator' }
    for (const s of steps) {
      const a = applyLayerSettings(s, env)
      log.push({ env: Object.fromEntries(Object.entries(env).sort()), pinned: [...a.pinned].sort() })
    }
    // the operator unsets a flag we wrote: the next apply takes it over again
    delete env[flagOf('supervisor')]
    const a = applyLayerSettings(choiceSets.mixed, env)
    log.push({ env: Object.fromEntries(Object.entries(env).sort()), pinned: [...a.pinned].sort() })
    expect(JSON.stringify(log, null, 2)).toMatchFileSnapshot('./__snapshots__/layer-settings-reapply.snap.json')
  })

  it('withLayerChoice and sanitizeLayerChoices', () => {
    const attempts: unknown[] = []
    const base = { supervisor: false }
    for (const id of [...ids, 'nonsense']) {
      for (const on of [true, false, undefined]) {
        try { attempts.push([id, String(on), withLayerChoice(base, id, on)]) } catch (e) { attempts.push([id, String(on), e instanceof LayerSettingError ? e.message : 'other error']) }
      }
    }
    const junk = [null, undefined, 5, 'x', [], { supervisor: 'yes', failure_match: false, approval_staging: true, diagnostics: false, nonsense: true, control_state: true }]
    attempts.push(junk.map((j) => sanitizeLayerChoices(j)))
    expect(JSON.stringify(attempts, null, 2)).toMatchFileSnapshot('./__snapshots__/layer-settings-choice.snap.json')
  })
})
