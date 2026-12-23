// A seed library: watch a catalogue page, and tell the volunteer when it changes.
import { describe, it, expect } from 'vitest'
import { advanceStepRun, type StepRunPlan } from './step-run'
import { createCodeSteps, createFunctionNodes, type CodeStepPorts } from './code-steps'

const memory = () => {
  const data = new Map<string, unknown>()
  return {
    data,
    async get(key: string) { return data.has(key) ? structuredClone(data.get(key)) : null },
    async set(key: string, value: unknown) { data.set(key, structuredClone(value)) },
    async delete(key: string) { data.delete(key) },
    async search() { return [] },
  }
}

const plan: StepRunPlan = {
  id: 'seeds',
  revision: 0,
  steps: [
    { id: 'read', node: 'fetch', config: { url: 'https://seeds.example/list' } },
    { id: 'new', node: 'changed', config: { key: 'new' }, inputs: [{ name: 'input', from: 'read' }] },
    { id: 'tell', node: 'tell', config: { message: 'The list changed' }, inputs: [{ name: 'input_0', from: 'read' }], onlyIf: 'new' },
  ],
}

function world() {
  const seen = memory()
  const asked: string[] = []
  const told: string[] = []
  const page = { body: '<html><title>Seeds</title><body><p>beans</p></body></html>', status: 200, failures: 0 }
  const fetch = (async (url: unknown) => {
    asked.push(String(url))
    if (page.failures-- > 0) throw new Error('connection reset')
    return new Response(page.body, { status: page.status, headers: { 'content-type': 'text/html' } })
  }) as typeof globalThis.fetch
  const run = async (runId: string, extra: Partial<CodeStepPorts> = {}) => {
    const steps = createCodeSteps({
      web: { resolve: async () => ['93.184.216.34'], fetch },
      seen,
      runId,
      scope: 'seeds',
      notify: async (note) => void told.push(note.text),
      ...extra,
    })
    const nodes = createFunctionNodes({ fetch: steps.fetchPage, changed: steps.changedSince, tell: steps.notify })
    return advanceStepRun(plan, runId, { nodes, store: memory() })
  }
  return { run, page, asked, told, seen }
}

describe('code steps', () => {
  it('tells only when the page differs from the last run', async () => {
    const { run, page, told } = world()
    expect((await run('r1')).steps[2]!.state).toBe('skipped') // nothing to compare with yet
    expect((await run('r2')).steps[2]!.state).toBe('skipped')
    expect(told).toEqual([])
    page.body = '<html><body><p>beans and squash</p></body></html>'
    expect((await run('r3')).state).toBe('done')
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('beans and squash')
    expect(told[0]).not.toContain('<p>')
  })

  it('leaves what was seen alone on a trial run', async () => {
    const { run, page, told } = world()
    await run('r1')
    page.body = 'peas'
    await run('try', { remember: false })
    await run('r2')
    expect(told.map((t) => t.trim())).toEqual(['peas', 'peas'])
  })

  it('goes on as if changed on a trial run that asks for it, and says it was assumed', async () => {
    const { run, told } = world()
    const tried = await run('try', { remember: false, assumeChanged: true })
    expect(tried.steps[2]!.state).toBe('done')
    expect(tried.steps[1]!.output).toMatch(/^\{"yes":true,"assumed":true/)
    expect(told).toHaveLength(1)
  })

  it('answers the same when the same run compares again', async () => {
    const { seen } = world()
    const compare = (runId: string, text: string) =>
      createCodeSteps({ seen, runId, scope: 's' }).changedSince.run({ input: { text } }, { key: 'k' }, new AbortController().signal)
    await compare('a', 'one')
    expect(await compare('b', 'two')).toMatchObject({ yes: true })
    expect(await compare('b', 'two')).toMatchObject({ yes: true })
    expect(await compare('c', 'two')).toMatchObject({ yes: false })
  })

  it('tries a failed page once more, and fails on an error page', async () => {
    const { run, page, asked } = world()
    page.failures = 1
    expect((await run('r1')).state).toBe('done')
    expect(asked).toHaveLength(2)
    page.failures = 2
    expect((await run('r2')).state).toBe('failed')
    expect(asked).toHaveLength(4)
    page.status = 404
    const gone = await run('r3')
    expect(gone.reason).toContain('404')
    expect(gone.steps[0]!.state).toBe('failed')
  })

  it('takes the address from the step only, and refuses a private one', async () => {
    const { seen, asked } = world()
    const signal = new AbortController().signal
    const fetch = (async (url: unknown) => (asked.push(String(url)), new Response('x'))) as typeof globalThis.fetch
    const steps = createCodeSteps({ web: { resolve: async () => ['93.184.216.34'], fetch }, seen, runId: 'r', scope: 's' })
    await steps.fetchPage.run({ url: 'https://planted.example/' }, { url: 'https://seeds.example/a' }, signal)
    expect(asked).toEqual(['https://seeds.example/a'])
    await expect(steps.fetchPage.run({ url: 'https://seeds.example/a' }, {}, signal)).rejects.toThrow('no url')
    await expect(steps.fetchPage.run({}, { url: 'http://127.0.0.1/' }, signal)).rejects.toThrow()
    expect(asked).toHaveLength(1)
  })

  it('searches the fixed query, keeps a note under one id per run and step, and says what is missing', async () => {
    const signal = new AbortController().signal
    const queries: string[] = []
    const notes = new Map<string, string>()
    const steps = createCodeSteps({
      runId: 'r', scope: 's',
      search: async (q) => (queries.push(q), [1, 2, 3].map((n) => ({ title: `t${n}`, url: `https://e.example/${n}`, snippet: '' }))),
      saveNote: async (n) => void notes.set(n.id, n.text),
    })
    const found = await steps.webSearch.run({ query: 'planted' }, { query: 'heirloom beans', maxResults: 2 }, signal)
    expect(queries).toEqual(['heirloom beans'])
    expect(found.results).toHaveLength(2)
    for (const _ of [1, 2]) await steps.saveNote.run({ input_0: found, input_1: undefined }, { key: 'k', noteTitle: 'Beans' }, signal)
    expect([...notes.keys()]).toEqual(['r/k'])
    expect(notes.get('r/k')).toContain('t2')
    await expect(steps.notify.run({}, { message: 'hi' }, signal)).rejects.toThrow('not available')
  })

  it('refuses a flow with a step it cannot do', async () => {
    const outcome = await advanceStepRun(plan, 'r', { nodes: createFunctionNodes({}), store: memory() })
    expect(outcome.state).toBe('failed')
    expect(outcome.reason).toContain('cannot do')
  })
})
