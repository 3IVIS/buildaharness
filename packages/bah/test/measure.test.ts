// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectFromDesign, readProject } from '@buildaharness/project'
import { loadPartCatalogue } from '@buildaharness/project/node'
import type { ILLMClient } from '@buildaharness/runtime'
import { createClaudeCliClient } from '../src/claude-client.js'
import { decisionsOf, formatMeasurement, measureProject, wilson } from '../src/measure.js'

const REF = join(resolve(import.meta.dirname, '../../..'), 'packages/doc-triage-reference')

describe('the arithmetic', () => {
  it('finds the true/false values of a record tree, by path', () => {
    expect(decisionsOf({ a: { needsAction: true, reason: 'x' }, b: [{ ok: false }] })).toEqual({ 'a.needsAction': true, 'b[0].ok': false })
    expect(decisionsOf('text')).toEqual({})
  })

  it('gives a wide interval for few runs and a narrow one for many', () => {
    const [lo3, hi3] = wilson(3, 3)
    expect(lo3).toBeGreaterThan(0.3)
    expect(lo3).toBeLessThan(0.5)
    expect(hi3).toBe(1)
    expect(wilson(90, 100)[0]).toBeGreaterThan(0.8)
    expect(wilson(0, 0)).toEqual([0, 1])
  })
})

describe('comparing outcomes', () => {
  it('does not mind the order of keys', async () => {
    const { equalOutcomes } = await import('../src/measure.js')
    expect(equalOutcomes([{ a: 'written', b: 'written' }], [{ b: 'written', a: 'written' }])).toBe(true)
    expect(equalOutcomes([{ a: 'written' }], [{ a: 'skipped' }])).toBe(false)
  })
})

describe('the claude command client', () => {
  it('sends the system prompt, no tools and the conversation, adds up the cost it reports, and says when it reports an error', async () => {
    const seen: { args: string[]; stdin: string }[] = []
    const client = createClaudeCliClient({ run: async (args, stdin) => (seen.push({ args, stdin }), JSON.stringify({ result: 'hello', total_cost_usd: 0.01 })) })
    expect(await client.callChatSync([{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }])).toBe('hello')
    expect(await client.callChatSync([{ role: 'user', content: 'again' }])).toBe('hello')
    expect(client.totalCostUsd).toBeCloseTo(0.02)
    expect(client.calls).toBe(2)
    expect(seen[0]!.args).toEqual(expect.arrayContaining(['-p', '--tools', '', '--system-prompt', 'be brief']))
    expect(seen[0]!.stdin).toBe('hi')
    const broken = createClaudeCliClient({ run: async () => JSON.stringify({ is_error: true, result: 'not logged in' }) })
    await expect(broken.callChatSync([{ role: 'user', content: 'x' }])).rejects.toThrow('not logged in')
    await expect(createClaudeCliClient({ run: async () => 'not json' }).callChatSync([{ role: 'user', content: 'x' }])).rejects.toThrow('expected form')
  })
})

describe('measuring a project with a model that is not scripted', () => {
  const read = () => {
    const design = JSON.parse(readFileSync(join(REF, 'design/doc-triage.app.json'), 'utf8'))
    const cases = [{ name: '01-good-answers.json', text: readFileSync(join(REF, 'cases/01-good-answers.json'), 'utf8') }]
    const r = readProject(projectFromDesign(design, { cases }), { catalogue: loadPartCatalogue() })
    if (!r.ok) throw new Error(JSON.stringify(r.issues))
    return r.project
  }
  const answer = (aNeedsAction: boolean) => JSON.stringify({ judged: [{ documentId: 'a.txt', needsAction: aNeedsAction, reason: 'Because.', due: 'Friday' }, { documentId: 'b.txt', needsAction: false, reason: 'Only notes.' }] })
  const fake = (replies: boolean[]): ILLMClient & { totalCostUsd: number } => {
    let n = 0
    return { nativeToolCalls: false, totalCostUsd: 0.5, callChat: async function* () { yield '' }, callChatSync: async () => answer(replies[n++ % replies.length]!), callChatStructured: async () => ({ content: '' }) }
  }

  it('says how often the decisions match the recorded ones, and the cost, and shows the interval', async () => {
    const m = await measureProject(read(), { client: fake([true, false, true]), runs: 3 })
    expect(m.cases).toHaveLength(1)
    const c = m.cases[0]!
    expect(c.runs).toBe(3)
    expect(c.recordedDecisions).toBe(2)
    expect(c.sameAsRecorded).toBe(2)
    expect(c.sameAsMajority).toBe(2)
    expect(c.modelCalls).toBe(3)
    expect(m.costUsd).toBe(0.5)
    const text = formatMeasurement(m)
    expect(text).toContain('same decisions as the case recorded: 2 of 3')
    expect(text).toContain('Intervals are 95%')
  }, 120_000)

  it('does not read a model that could not be reached as a change in what the app does', async () => {
    const down: ILLMClient & { totalCostUsd: number } = { nativeToolCalls: false, totalCostUsd: 0, callChat: async function* () { yield '' }, callChatSync: async () => { throw new Error('Not logged in') }, callChatStructured: async () => { throw new Error('Not logged in') } }
    const m = await measureProject(read(), { client: down, runs: 2 })
    const c = m.cases[0]!
    expect(c.failed).toBe(2)
    expect(c.sameAsRecorded).toBe(0)
    expect(c.modelError).toBe('Not logged in')
    expect(formatMeasurement(m)).toContain('the model could not be used: Not logged in')
    expect(formatMeasurement(m)).not.toContain('same outcomes')
  }, 120_000)

  it('stops at the cost limit and says so', async () => {
    const m = await measureProject(read(), { client: fake([true]), runs: 5, maxCostUsd: 0.5 })
    expect(m.stoppedEarly).toContain('cost limit')
    expect(m.cases[0]?.runs ?? 0).toBe(0)
  }, 120_000)
})

describe('what a measurement cannot be tricked into spending', () => {
  it('refuses a flag with no value rather than falling back to the default backend', async () => {
    const { main } = await import('../src/cli.js')
    for (const flags of [['--runs'], ['--model'], ['--backend', '--runs', '1']]) {
      expect(await main(['measure', 'nowhere', ...flags], () => undefined, () => undefined)).toBe(2)
    }
  })

  it('counts the cost of a call the claude command reports as failed', async () => {
    const { createClaudeCliClient } = await import('../src/claude-client.js')
    const client = createClaudeCliClient({ run: async () => JSON.stringify({ is_error: true, total_cost_usd: 5, result: 'no' }) })
    await expect(client.callChatSync([{ role: 'user', content: 'x' }])).rejects.toThrow('claude reported an error')
    expect(client.totalCostUsd).toBe(5)
  })
})
