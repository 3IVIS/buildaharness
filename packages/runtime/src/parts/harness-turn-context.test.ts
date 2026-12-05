import { describe, expect, it } from 'vitest'
import type { LayerTelemetryRow, RunState } from '@buildaharness/harness'
import type { EscalationPlan } from './layer-policy'
import { createFactSeeder, createLayerUse, createTaskNotes, createTurnTelemetry, resolveTurnPlans, reviewFactStatements } from './harness-turn-context'

const mkPlan = (mode: string, tag: string): EscalationPlan =>
  ({ mode, tier: 'T1', policy: { failure_match: { decision: tag } } }) as unknown as EscalationPlan
const state = { consecutiveFailures: 0 } as unknown as RunState

describe('resolveTurnPlans', () => {
  it('static: one resolve, the failure plan is the plan, no shadow decision', () => {
    const calls: unknown[] = []
    const p = resolveTurnPlans({ mode: 'static', runState: state, resolve: (m, s, x) => (calls.push([m, s, x]), mkPlan(m, 'a')) })
    expect(calls).toHaveLength(1)
    expect(p.failurePlan).toBe(p.plan)
    expect(p.shadowFailureDecision).toBeUndefined()
  })
  it('adaptive: failure plan after one failure with the layer first; reevaluate keeps the live plan', () => {
    const calls: Array<[string, number | undefined, unknown]> = []
    const p = resolveTurnPlans({ mode: 'adaptive', runState: state, resolve: (m, s, x) => (calls.push([m, s?.consecutiveFailures, x]), mkPlan(m, String(calls.length))) })
    expect(calls[1]).toEqual(['adaptive', 1, { priority: ['failure_match'] }])
    expect(p.live()).toBe(p.plan)
    const next = p.reevaluate(3)
    expect(calls[2]).toEqual(['adaptive', 3, undefined])
    expect(p.live()).toBe(next)
  })
  it('shadow: the adaptive decision for the failure layer', () => {
    const p = resolveTurnPlans({ mode: 'shadow', runState: state, resolve: (m) => mkPlan(m, m) })
    expect(p.shadowFailureDecision).toEqual({ decision: 'adaptive' })
  })
  it('no run state: no second resolve', () => {
    let n = 0
    resolveTurnPlans({ mode: 'adaptive', runState: undefined, resolve: (m) => (n++, mkPlan(m, 'x')) })
    expect(n).toBe(1)
  })
})

describe('createFactSeeder', () => {
  const facts = ['a', 'b', 'c', 'x']
  it('first call: prior then new; later calls: new only', () => {
    const seed = createFactSeeder({ facts, current: ['n1', 'n2'], text: (f) => f, isPriorEligible: (f) => f !== 'x', cap: 2 })
    expect(seed('o')).toEqual([{ statement: 'b' }, { statement: 'c' }, { statement: 'n1', isNew: true }, { statement: 'n2', isNew: true }])
    expect(seed('o')).toEqual([{ statement: 'n1', isNew: true }, { statement: 'n2', isNew: true }])
  })
  it('keepCurrent drops this turn facts', () => {
    const seed = createFactSeeder({ facts: [], current: ['n1', 'm'], text: (f) => f, isPriorEligible: () => true, keepCurrent: (f) => f !== 'm', cap: 5 })
    expect(seed('o')).toEqual([{ statement: 'n1', isNew: true }])
  })
  it('reviewFactStatements dedupes after the cap', () => {
    expect(reviewFactStatements(['a', 'a', 'b', 'z'], (f) => f !== 'z', (f) => f, 3)).toEqual([{ statement: 'a' }, { statement: 'b' }])
  })
})

describe('createTurnTelemetry', () => {
  it('writes an outcome row with a unique id, a feedback row against it, and never throws', () => {
    const rows: Array<[LayerTelemetryRow, string]> = []
    const t = createTurnTelemetry({ sink: (r, k) => { rows.push([r, k]) }, now: () => 1 })
    t.recordFeedback(true)
    expect(rows).toHaveLength(0)
    t.recordTurn('turn:s', mkPlan('static', 'a'), [{ layer: 'recovery', fired: true, reason: 'r' }] as never, null, true)
    t.recordTurn('turn:s', mkPlan('static', 'a'), [{ layer: 'recovery', fired: true, reason: 'r' }] as never, null, true)
    const keys = rows.map(([, k]) => k)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys[0]).toMatch(/^layer_outcome:turn:s:/)
    t.recordFeedback(false)
    expect(rows.at(-1)?.[1]).toBe(`layer_outcome_feedback:${keys[1]!.slice('layer_outcome:'.length)}`)
    const bad = createTurnTelemetry({ sink: () => { throw new Error('x') } })
    expect(() => bad.recordTurn('r', mkPlan('static', 'a'), [], null, true)).not.toThrow()
  })
  it('a shadow plan also writes the shadow row', () => {
    const keys: string[] = []
    const t = createTurnTelemetry({ sink: (_r, k) => { keys.push(k) } })
    const plan = { ...mkPlan('shadow', 'a'), shadow: { policy: { failure_match: { decision: 'off' } }, tier: 'T1' } } as unknown as EscalationPlan
    t.recordTurn('r', plan, [{ layer: 'recovery', fired: true, reason: 'r' }] as never, null, true, { layerUse: { failure_match: { calls: 1, tokens: 3 } }, shadowFailureDecision: { decision: 'full' } as never })
    expect(keys.some((k) => k.startsWith('shadow_turn:'))).toBe(true)
  })
})

describe('createLayerUse and createTaskNotes', () => {
  it('counts calls and tokens per layer and forwards usage', () => {
    const seen: unknown[] = []
    const { layerUse, usageFor } = createLayerUse((u: { inputTokens?: number; outputTokens?: number }) => seen.push(u))
    usageFor('a')({ inputTokens: 2, outputTokens: 3 })
    usageFor('a')({})
    expect(layerUse.a).toEqual({ calls: 2, tokens: 5 })
    expect(seen).toHaveLength(2)
  })
  it('keeps the reason by task id', () => {
    const t = createTaskNotes()
    t.onNotAccomplished({ taskId: 'x', reason: 'r' })
    expect(t.notes).toEqual({ x: 'r' })
  })
})
