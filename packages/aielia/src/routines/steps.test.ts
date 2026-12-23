import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import type { ILLMClient } from '@buildaharness/runtime'
import { advanceRoutineRun, createRoutineRun } from './compile.js'
import { createRoutineNodes } from './steps.js'
import { createRoutine } from './model.js'
import type { Routine, RoutineRun } from './model.js'

const routine: Routine = {
  ...createRoutine({ id: 'price-watch', name: 'Price watch' }),
  steps: [
    { id: 'page', order: 0, title: 'Fetch', type: 'fetch_page', url: 'https://shop.example/price' },
    { id: 'changed', order: 1, title: 'Changed?', type: 'changed_since_last', input: 'page' },
    { id: 'note', order: 2, title: 'Note', type: 'save_note', noteTitle: 'Price', inputs: ['page'], onlyIf: 'changed' },
    { id: 'tell', order: 3, title: 'Tell', type: 'notify', message: 'Checked', inputs: ['note'] },
  ],
}

function world() {
  const seen = new InMemoryAdapter()
  const told: string[] = []
  const notes: string[] = []
  const page = { body: '10 EUR' }
  const run = async (id: string, trigger: RoutineRun['trigger'] = 'schedule') => {
    const record = createRoutineRun(routine, { id, trigger, now: 1 })
    const nodes = createRoutineNodes(record, {
      web: { resolve: async () => ['93.184.216.34'], fetch: (async () => new Response(page.body)) as typeof fetch },
      seen,
      notify: async (n) => void told.push(n.text),
      saveNote: async (n) => void notes.push(n.id),
    })
    return (await advanceRoutineRun(routine, record, { nodes, store: new InMemoryAdapter() })).run
  }
  return { run, page, told, notes }
}

describe('routine code steps', () => {
  it('runs a price watch, and a test run does not use up the change', async () => {
    const { run, page, notes, told } = world()
    expect((await run('r1')).state).toBe('done')
    expect(notes).toEqual([])
    page.body = '12 EUR'
    await run('try', 'test')
    const real = await run('r2')
    expect(real.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done'])
    expect(notes).toEqual(['try/note', 'r2/note'])
    // the skipped note leaves the last step with nothing to show, and it still runs
    expect((await run('r3')).steps.map((s) => s.state)).toEqual(['done', 'done', 'skipped', 'done'])
    expect(told.at(-1)).toBe('')
  })

  it('fails by name on a step type this place cannot do', async () => {
    const record = createRoutineRun(routine, { id: 'r', trigger: 'person', now: 1 })
    const nodes = createRoutineNodes(record, {}, { notify: undefined })
    const { run } = await advanceRoutineRun(routine, record, { nodes, store: new InMemoryAdapter() })
    expect(run.state).toBe('failed')
    expect(run.reason).toContain('routine.notify')
  })
})

describe('routine model steps', () => {
  const digest: Routine = {
    ...createRoutine({ id: 'digest', name: 'Digest' }),
    steps: [
      { id: 'page', order: 0, title: 'Fetch', type: 'fetch_page', url: 'https://shop.example/price' },
      { id: 'cheap', order: 1, title: 'Cheap?', type: 'ask_model', task: 'judge', instructions: 'Is it under 11 EUR?', inputs: ['page'] },
      { id: 'mail', order: 2, title: 'Draft', type: 'write_email', instructions: 'Say so.', inputs: ['page'], onlyIf: 'cheap' },
      { id: 'note', order: 3, title: 'Note', type: 'save_note', noteTitle: 'Draft', inputs: ['mail'], onlyIf: 'cheap' },
    ],
  }

  async function run(...replies: string[]) {
    const notes: string[] = []
    const record = createRoutineRun(digest, { id: 'r', trigger: 'person', now: 1 })
    const nodes = createRoutineNodes(record, {
      web: { resolve: async () => ['93.184.216.34'], fetch: (async () => new Response('10 EUR')) as typeof fetch },
      saveNote: async (n) => void notes.push(n.text),
      model: { client: { callChatStructured: async () => ({ content: replies.shift() ?? '' }) } as unknown as ILLMClient },
    })
    return { run: (await advanceRoutineRun(digest, record, { nodes, store: new InMemoryAdapter() })).run, notes }
  }

  it('drafts only when the judge says yes, and an unusable answer fails the run', async () => {
    const yes = await run('{"answer": true, "reason": "10"}', '{"subject": "Cheap", "body": "10 EUR"}')
    expect(yes.run.state).toBe('done')
    expect(yes.notes).toEqual(['Subject: Cheap\n\n10 EUR'])

    const no = await run('{"answer": false, "reason": ""}')
    expect(no.run.steps.map((s) => s.state)).toEqual(['done', 'done', 'skipped', 'skipped'])

    const unusable = await run('probably')
    expect(unusable.run.state).toBe('failed')
    expect(unusable.notes).toEqual([])
  })
})
