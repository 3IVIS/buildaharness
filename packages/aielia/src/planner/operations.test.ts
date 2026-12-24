import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, adapterLogStore, createChangeLog, createOperationBatch } from '@buildaharness/runtime'
import type { Subject } from '@buildaharness/runtime'
import { createWorkplan, readWorkplan } from './model.js'
import type { Workplan } from './model.js'
import { applyWorkplanOperations, previewWorkplanChange, workplanFromItems, workplanItems, workplanRules, workplanView } from './operations.js'
import type { WorkplanAuthor, WorkplanItem, WorkplanOperation } from './operations.js'

function apply(plan: Workplan, ops: WorkplanOperation[], by: WorkplanAuthor = 'person'): Workplan {
  const result = applyWorkplanOperations(plan, ops, { by })
  if (!result.ok) throw new Error(JSON.stringify(result.reasons))
  return result.plan
}
function refused(plan: Workplan, ops: unknown[], by: WorkplanAuthor = 'person'): string {
  const before = structuredClone(plan)
  const result = applyWorkplanOperations(plan, ops, { by })
  expect(plan).toEqual(before)
  if (result.ok) throw new Error('was not refused')
  return result.reasons.map((r) => r.reason).join('; ')
}
const add = (id: string, parentId?: string, extra: object = {}): WorkplanOperation => ({ op: 'add_task', id, title: `Task ${id}`, parentId, ...extra })
const link = (from: string, to: string): WorkplanOperation => ({ op: 'add_link', from, to })

/** a { a1, a2 }, b, c; b after a. */
const base = () => apply(createWorkplan('p'), [add('a'), add('a1', 'a', { duration: 2 }), add('a2', 'a', { duration: 3 }), add('b', undefined, { duration: 1 }), add('c'), link('a', 'b')])

describe('the rules of the plan model', () => {
  it('derives a parent from its children and refuses a typed value on it', () => {
    const plan = apply(base(), [{ op: 'update_task', id: 'a1', status: 'done' }])
    expect(workplanView(plan, '2027-03-01').status.a).toBe('doing')
    expect(refused(plan, [{ op: 'update_task', id: 'a', duration: 4 }])).toMatch(/has subtasks/)
    expect(refused(plan, [{ op: 'update_task', id: 'a', status: 'done' }])).toMatch(/has subtasks/)
    expect(apply(plan, [{ op: 'update_task', id: 'a', title: 'Renamed' }]).tasks[0]!.title).toBe('Renamed')
  })

  it('does not read a value left on a task that has since gained subtasks', () => {
    const plan = apply(createWorkplan('p'), [add('a', undefined, { status: 'dropped', duration: 9 }), add('a1', 'a', { duration: 2 })])
    const view = workplanView(plan, '2027-03-01')
    expect(view.status.a).toBe('todo')
    expect(view.schedule.ok && view.schedule.tasks.a!.duration).toBe(2)
  })

  it('refuses a link between a task and its ancestor, and on itself', () => {
    expect(refused(base(), [link('a', 'a1')])).toMatch(/above or below/)
    expect(refused(base(), [link('a1', 'a')])).toMatch(/above or below/)
    expect(refused(base(), [link('c', 'c')])).toMatch(/itself/)
  })

  it('means all leaves by a link on a parent, and names the circle it refuses', () => {
    expect(refused(base(), [link('b', 'a2')])).toMatch(/circle: b "Task b" → a2 "Task a2" → b/)
  })

  it('refuses a move that would make a circle or an ancestor link', () => {
    const plan = apply(base(), [link('b', 'c')])
    expect(refused(plan, [{ op: 'move_task', id: 'c', parentId: 'a' }])).toMatch(/circle/)
    expect(refused(plan, [{ op: 'move_task', id: 'b', parentId: 'a' }])).toMatch(/above or below/)
    expect(refused(plan, [{ op: 'move_task', id: 'a', parentId: 'a1' }])).toMatch(/under itself/)
    expect(apply(plan, [{ op: 'move_task', id: 'c', index: 0 }]).revision).toBe(plan.revision + 1)
  })

  it('removes a subtree with its links and names the tasks left without a predecessor', () => {
    const plan = base()
    const ops: WorkplanOperation[] = [{ op: 'remove_task', id: 'a' }]
    const after = apply(plan, ops)
    expect(after.tasks.map((t) => t.id)).toEqual(['b', 'c'])
    expect(after.links).toEqual([])
    const preview = previewWorkplanChange(plan, ops, after)
    expect(preview.removed).toEqual(['a', 'a1', 'a2'])
    expect(preview.orphaned).toEqual(['b'])
    expect(preview.reasons).toContain('removes')
    expect(readWorkplan(after).ok).toBe(true)
  })

  it('applies all or none, against the revision', () => {
    const plan = base()
    expect(refused(plan, [add('d'), { op: 'update_task', id: 'nope', title: 'x' }])).toMatch(/no task nope/)
    expect(refused(plan, [{ op: 'update_task', id: 'c', origin: 'person' }])).toMatch(/not a valid operation/)
    expect(applyWorkplanOperations(plan, [add('d')], { by: 'model', baseRevision: plan.revision - 1 })).toMatchObject({ ok: false, stale: true })
    expect(applyWorkplanOperations(plan, [], { by: 'model' })).toMatchObject({ ok: true, changed: false, plan })
  })

  it('marks what a model adds, and only the person makes a link drawn', () => {
    const plan = apply(base(), [add('d', undefined, { duration: 2 }), link('c', 'd')], 'model')
    expect(plan.tasks.find((t) => t.id === 'd')).toMatchObject({ origin: 'model', durationGuess: true })
    expect(plan.links.at(-1)!.origin).toBe('proposed')
    const confirmed = apply(plan, [link('c', 'd'), { op: 'update_task', id: 'd', duration: 2 }])
    expect(confirmed.links.at(-1)!.origin).toBe('drawn')
    expect(confirmed.tasks.find((t) => t.id === 'd')!.durationGuess).toBeUndefined()
    expect(refused(confirmed, [link('c', 'd')], 'model')).toMatch(/already depends/)
  })
})

describe('links to other apps', () => {
  const ref = { app: 'write', kind: 'article', id: 'a-1' }

  it('are set by the person and never by a model', () => {
    const op: WorkplanOperation = { op: 'update_task', id: 'b', refs: [ref] }
    expect(apply(base(), [op]).tasks.find((t) => t.id === 'b')?.refs).toEqual([ref])
    expect(applyWorkplanOperations(base(), [op], { by: 'model' }).ok).toBe(false)
  })
})

describe('when a batch must be previewed', () => {
  const reasons = (plan: Workplan, ops: WorkplanOperation[], suggest?: boolean) => previewWorkplanChange(plan, ops, apply(plan, ops, 'model'), { suggest }).reasons

  it('lets a small change through, and suggestions never', () => {
    expect(reasons(base(), [add('d')])).toEqual([])
    expect(reasons(base(), [add('d')], true)).toEqual(['suggest'])
  })

  it('shows a done task, a drawn link and many tasks first', () => {
    const done = apply(base(), [{ op: 'update_task', id: 'c', status: 'done' }])
    expect(reasons(done, [{ op: 'update_task', id: 'c', title: 'x' }])).toEqual(['done_task'])
    expect(reasons(base(), [{ op: 'update_link', id: base().links[0]!.id, lag: 2 }])).toEqual(['drawn_link'])
    expect(reasons(base(), [{ op: 'remove_link', id: base().links[0]!.id }])).toEqual(['removes', 'drawn_link'])
    expect(reasons(base(), [1, 2, 3, 4, 5].map((n) => add(`n${n}`)))).toEqual([])
    expect(reasons(base(), [1, 2, 3, 4, 5, 6].map((n) => add(`n${n}`)))).toEqual(['many_tasks'])
  })
})

describe('the computed view', () => {
  it('schedules, lists what is ready and applies lag', () => {
    const plan = apply(base(), [{ op: 'set_calendar', projectStart: '2027-03-01' }, { op: 'update_link', id: base().links[0]!.id, lag: 2 }])
    const view = workplanView(plan, '2027-03-01')
    expect(view.schedule.ok && view.schedule.tasks.b!.start).toBe('2027-03-08')
    expect(view.ready).toEqual(['a1', 'a2', 'c'])
    expect(view.numbers.a2).toBe('1.2')
    expect(workplanView(apply(plan, [{ op: 'update_task', id: 'c', status: 'blocked' }]), '2027-03-01').ready).not.toContain('c')
  })

  it('reports each code check, and none of them on a clean plan', () => {
    const clean = apply(createWorkplan('p'), [add('a', undefined, { duration: 1 })])
    expect(workplanView(clean, '2027-03-01').findings).toEqual([])

    const plan = apply(createWorkplan('p'), [
      { op: 'set_calendar', projectStart: '2027-03-01', deadline: '2027-03-02' },
      add('a', undefined, { duration: 5, due: '2027-03-01' }),
      add('b', undefined, { duration: 1, status: 'done' }),
      add('c', undefined, { status: 'blocked' }),
      add('d', undefined, { duration: 1, status: 'dropped' }),
      add('e', undefined, { duration: 1 }),
      add('s'),
      add('s1', 's', { status: 'dropped' }),
      link('a', 'b'),
      link('d', 'e'),
    ])
    const checks = workplanView(plan, '2027-03-01').findings.map((f) => `${f.check}:${f.taskId ?? ''}`)
    expect(checks).toEqual(expect.arrayContaining(['late:a', 'deadline_missed:', 'no_estimate:c', 'depends_on_dropped:e', 'done_before_predecessor:b', 'blocked_without_reason:c', 'empty_summary:s']))
  })
})

describe('the rules under the shared operation batch', () => {
  it('applies a batch of them, undoes it exactly and refuses one that breaks a rule', async () => {
    const items = new Map(workplanItems(base()).map((i) => [i.id, i.state]))
    const start = workplanFromItems([...items].map(([id, state]) => ({ id, state })), 0)
    const subject: Subject<WorkplanItem> = {
      read: async (id) => structuredClone(items.get(id) ?? null),
      write: async (changes) => changes.map(({ id, to }) => {
        if (to === null) items.delete(id)
        else items.set(id, structuredClone(to))
        return { id }
      }),
      same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    }
    const batch = createOperationBatch<WorkplanItem, WorkplanOperation>({
      log: createChangeLog<WorkplanItem>({ kind: 'workplan', subject, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'log:', retain: 10 }) }),
      read: async () => ({ items: [...items].map(([id, state]) => ({ id, state: structuredClone(state) })) }),
      rules: workplanRules('model'),
    })
    expect((await batch.preview([link('b', 'a1')])).status).toBe('rejected')

    const result = await batch.apply(await batch.preview([add('d'), link('b', 'd'), { op: 'remove_task', id: 'a1' }]), { label: 'change', confirmed: true })
    expect(result.status).toBe('applied')
    expect(items.has('task:d')).toBe(true)
    expect(items.has('task:a1')).toBe(false)

    if (result.status === 'applied') await batch.undo(result.record.actionId)
    const restored = workplanFromItems([...items].map(([id, state]) => ({ id, state })), 0)
    const sorted = (plan: Workplan) => [...plan.tasks].sort((x, y) => x.id.localeCompare(y.id))
    expect(sorted(restored)).toEqual(sorted(start))
    expect(restored.links).toEqual(start.links)
  })
})

describe('any sequence of operations', () => {
  it('leaves a plan that still reads back, whether each batch is taken or refused', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let plan = createWorkplan('p')
    let made = 0
    let taken = 0
    let turnedDown = 0
    for (let i = 0; i < 500; i++) {
      const pick = () => plan.tasks[random(plan.tasks.length + 1)]?.id ?? 'none'
      const ops: WorkplanOperation[] = [
        [add(`n${++made}`, random(2) ? undefined : pick())],
        [add(`n${++made}`, random(2) ? undefined : pick())],
        [link(pick(), pick())],
        [link(pick(), pick())],
        [{ op: 'move_task' as const, id: pick(), parentId: random(3) ? pick() : undefined, index: random(4) }],
        random(4) ? [link(pick(), pick())] : [{ op: 'remove_task' as const, id: pick() }],
      ][random(6)]!
      const result = applyWorkplanOperations(plan, ops, { by: random(2) ? 'person' : 'model' })
      if (result.ok) {
        plan = result.plan
        taken++
      } else turnedDown++
      const read = readWorkplan(plan)
      if (!read.ok) throw new Error(`step ${i}: ${read.reason}`)
    }
    expect(taken).toBeGreaterThan(100)
    expect(turnedDown).toBeGreaterThan(30)
    expect(plan.links.length).toBeGreaterThan(0)
  })
})
