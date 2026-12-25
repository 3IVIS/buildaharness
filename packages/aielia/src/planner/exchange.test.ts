import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { appendWorkplan, exportWorkplanCsv, exportWorkplanJson, exportWorkplanMarkdown, importWorkplan } from './exchange.js'
import { createWorkplan, readWorkplan } from './model.js'
import type { Workplan, WorkplanTask } from './model.js'
import { createPlanStoreService } from './plan-service.js'

const task = (id: string, order: number, title: string, more: Partial<WorkplanTask> = {}): WorkplanTask => ({ id, order, title, notes: '', doneWhen: '', status: 'todo', origin: 'person', ...more })

function sample(): Workplan {
  return {
    ...createWorkplan('p1', 'Office move'),
    goal: 'Be in by spring',
    doneMeans: 'Everyone works\nfrom the new place',
    projectStart: '2027-03-01',
    deadline: '2027-04-30',
    calendar: { workingDays: [1, 2, 3, 4], holidays: ['2027-03-26'] },
    tasks: [
      task('t1', 0, 'Find a place'),
      task('t2', 0, 'Visit: three offices', { parentId: 't1', duration: 5, durationGuess: true, status: 'done', actualStart: '2027-03-01', actualFinish: '2027-03-08' }),
      task('t3', 1, 'Sign', { parentId: 't1', duration: 0, status: 'blocked', blockedReason: 'lawyer', notes: 'line one\nafter: not a link', doneWhen: 'signed', owner: '=Sam', origin: 'model' }),
      task('t4', 1, 'Move', { duration: 2, notBefore: '2027-04-01', due: '2027-04-20' }),
    ],
    links: [
      { id: 'l1', kind: 'depends', from: { type: 'task', id: 't2' }, to: { type: 'task', id: 't3' }, origin: 'drawn', lag: 0 },
      { id: 'l2', kind: 'depends', from: { type: 'task', id: 't1' }, to: { type: 'task', id: 't4' }, origin: 'proposed', lag: -1, reason: 'keys: needed\nfirst' },
    ],
  }
}

const read = (text: string, format: 'markdown' | 'json', id = 'p1') => {
  const result = importWorkplan(text, format, id)
  if (!result.ok) throw new Error(`${result.line}: ${result.reason}`)
  return result.plan
}

describe('plan import and export', () => {
  it('round-trips through JSON', () => {
    expect(read(exportWorkplanJson(sample()), 'json')).toEqual(sample())
  })

  it('round-trips tree, dependencies, durations and task fields through Markdown', () => {
    expect(read(exportWorkplanMarkdown(sample()), 'markdown')).toEqual(sample())
  })

  it('reads a hand-written outline', () => {
    const plan = read('- Plan party\n  - Book room\n  - Invite\n    after: 1.1\n    bring a list\n', 'markdown')
    expect(plan.tasks.map((t) => [t.title, t.parentId, t.order])).toEqual([['Plan party', undefined, 0], ['Book room', 't1', 0], ['Invite', 't1', 1]])
    expect(plan.tasks[2]!.notes).toBe('bring a list')
    expect(plan.links).toMatchObject([{ from: { id: 't2' }, to: { id: 't3' }, origin: 'drawn', lag: 0 }])
  })

  it.each([
    ['- a\nloose', 2],
    ['- a\n  duration: soon', 2],
    ['- a\n  due: 2027-02-30', 2],
    ['- a\n  status: maybe', 2],
    ['- a\n  after: 7', 2],
    ['- a\n  after: the first one', 2],
    ['- a\n  after: 2\n- b\n  after: 1', 4],
    ['- a\n  - b\n    after: 1', 3],
    ['deadline: soon\n- a', 1],
  ])('refuses %j with its line', (text, line) => {
    expect(importWorkplan(text, 'markdown', 'p1')).toMatchObject({ ok: false, line })
  })

  it('refuses damaged JSON with the line, and a wrong record with the reason', () => {
    expect(importWorkplan('{\n  "id": \n}', 'json', 'p1')).toMatchObject({ ok: false, line: 3 })
    expect(importWorkplan('{"tasks": []}', 'json', 'p1')).toMatchObject({ ok: false })
  })

  it('appends without colliding ids', () => {
    const merged = appendWorkplan(sample(), sample())
    expect(readWorkplan(merged).ok).toBe(true)
    expect(new Set(merged.tasks.map((t) => t.id)).size).toBe(8)
    expect(new Set(merged.links.map((l) => l.id)).size).toBe(4)
    expect(merged.tasks.filter((t) => t.parentId === undefined).map((t) => t.order)).toEqual([0, 1, 2, 3])
  })

  it('writes CSV in outline order with computed dates and no live formulas', () => {
    const rows = exportWorkplanCsv(sample(), '2027-03-10').split('\r\n')
    expect(rows[0]).toContain('number,title,status,duration,start,finish')
    expect(rows[2]).toContain('1.1,Visit: three offices,done,5,2027-03-01')
    expect(exportWorkplanCsv(sample(), '2027-03-10')).toContain("'=Sam")
  })

  it('imports into the store, as a new plan and as one undo step', async () => {
    const service = createPlanStoreService({ memory: new InMemoryAdapter() })
    const made = await service.importNew(exportWorkplanMarkdown(sample()), 'markdown')
    expect(made.ok).toBe(true)
    expect(await service.importNew('nonsense', 'markdown')).toMatchObject({ ok: false, line: 1 })
    expect(await service.list()).toHaveLength(1)
    const before = (await service.load('p1'))!
    expect(await service.importInto('p1', '- one more', 'markdown')).toMatchObject({ ok: true, changed: true })
    expect((await service.load('p1'))!.tasks).toHaveLength(5)
    await service.undo('p1')
    expect((await service.load('p1'))!.tasks).toEqual(before.tasks)
  })
})

describe('a file with nothing in it', () => {
  it('is refused rather than made into an "Untitled plan"', () => {
    for (const text of ['', '\n\n  \n']) expect(importWorkplan(text, 'markdown', 'p1')).toEqual({ ok: false, reason: 'there is no plan in this file' })
    expect(importWorkplan('# Just a title\n', 'markdown', 'p1').ok).toBe(true)
  })
})
