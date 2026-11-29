import { describe, expect, it } from 'vitest'
import { loadScenarios, runScenario } from './run-scenario.js'

// The free half of Aielia's behaviour gate (CONTRIBUTING.md): the fixed scenarios with the scripted model client. It
// shows the assistant's own mechanics (approval, memory, tool use) still work; it says nothing about a real model.

const scenarios = loadScenarios()

describe('behaviour gate scenarios (scripted model)', () => {
  it('has uniquely named scenarios, each saying what it protects and what a judge checks', () => {
    expect(scenarios.length).toBeGreaterThan(0)
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(scenarios.length)
    for (const s of scenarios) expect([s.protects, s.judge].every((text) => text.length > 0)).toBe(true)
  })

  it.each(scenarios.map((s) => [s.id, s] as const))('%s', async (_id, scenario) => {
    const outcome = await runScenario(scenario)
    expect(outcome.problems).toEqual([])
    if (scenario.scripted.endsWith) expect(outcome.lastStatus).toBe(scenario.scripted.endsWith)
    expect(outcome.modelCalls).toBeGreaterThan(0)
    console.info(`behaviour gate ${outcome.id}: ${outcome.modelCalls} model calls`)
  })

  it('reports a broken expectation, so it can fail', async () => {
    const [first] = scenarios
    const broken = { ...first, turns: [{ ...first.turns[0], expect: { replyContains: ['not in the reply'] } }] }
    expect((await runScenario(broken)).problems).toHaveLength(1)
  })
})
