import { describe, it, expect } from 'vitest'
import { InMemoryExperienceStore, UnavailableExperienceStore } from '../state/experience-store.js'
import { StrategyState } from '../state/strategy-state.js'
import { CanvasRunFormatError, deserializeCanvasRun, serializeCanvasRun } from './serialize.js'
import { createCanvasRun, runCanvasNode } from './canvas-nodes.js'

describe('StrategyState.fromJSONLenient', () => {
  const custom = { ...new StrategyState().toJSON(), current_strategy: 'MY_OWN', recovery_strategy_order: ['MY_OWN', 'DIRECT_EDIT'] }
  it('reads custom strategy names that the strict loader refuses', () => {
    expect(() => StrategyState.fromJSON(custom as never)).toThrow()
    const s = StrategyState.fromJSONLenient(custom)
    expect(s.current_strategy).toBe('MY_OWN')
    expect(s.recovery_strategy_order).toEqual(['MY_OWN', 'DIRECT_EDIT'])
  })
  it('still checks the other fields', () => {
    expect(() => StrategyState.fromJSONLenient({ ...custom, switch_count: -1 })).toThrow()
  })
})

describe('serializing a canvas run', () => {
  it('round-trips a run that has been through nodes, with its extra slots and a custom strategy order', async () => {
    const run = createCanvasRun('r')
    await runCanvasNode('gather_evidence', run, { source_tool: 'web' }, { tool_output: 'hello' })
    await runCanvasNode('recovery_node', run, { strategy_order_override: ['MY_OWN', 'DIRECT_EDIT'] }, { verification_result: { failed_layers: ['a'] } })
    await runCanvasNode('evidence_store_node', run, {}, {}, { deps: { probeTool: () => true } })
    run.processConceptId = 'p'
    const json = JSON.parse(JSON.stringify(serializeCanvasRun(run)))
    const back = deserializeCanvasRun(json)
    expect(JSON.parse(JSON.stringify(serializeCanvasRun(back)))).toEqual(json)
    expect(back.runId).toBe('r')
    expect(back.toolManifest).not.toBeNull()
    expect(back.processConceptId).toBe('p')
  })

  it('writes the attached store as shared, unavailable or inline', () => {
    const shared = new InMemoryExperienceStore()
    const run = createCanvasRun('r')
    expect(serializeCanvasRun(run).experience_store).toBeNull()
    run.attachedExperienceStore = shared
    expect(serializeCanvasRun(run, { sharedStore: shared }).experience_store).toEqual({ kind: 'shared' })
    expect(serializeCanvasRun(run).experience_store?.kind).toBe('inline')
    run.attachedExperienceStore = new UnavailableExperienceStore()
    const json = serializeCanvasRun(run)
    expect(json.experience_store).toEqual({ kind: 'unavailable' })
    expect(deserializeCanvasRun(json).attachedExperienceStore?.available).toBe(false)
    expect(() => deserializeCanvasRun({ ...json, experience_store: { kind: 'shared' } })).toThrow(CanvasRunFormatError)
    expect(deserializeCanvasRun({ ...json, experience_store: { kind: 'shared' } }, { sharedStore: shared }).attachedExperienceStore).toBe(shared)
  })

  it('refuses what is not a run, and fills in what is missing', () => {
    expect(() => deserializeCanvasRun(null)).toThrow(CanvasRunFormatError)
    expect(() => deserializeCanvasRun({ format: 2, run_id: 'a' })).toThrow(CanvasRunFormatError)
    expect(() => deserializeCanvasRun({ format: 1, run_id: 'a', state: { taskGraph: 'x' } })).toThrow(CanvasRunFormatError)
    const bare = deserializeCanvasRun({ format: 1, run_id: 'a' })
    expect(bare.worldModel.beliefs).toEqual([])
    expect(bare.strategyState.current_strategy).toBe('DIRECT_EDIT')
  })
})
