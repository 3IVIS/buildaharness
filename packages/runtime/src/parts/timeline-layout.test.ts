import { describe, it, expect } from 'vitest'
import { projectDays, scheduleTree } from './schedule'
import { timelineDrag, timelineLayout, type TimelineInput } from './timeline-layout'

const items = [
  { id: 'a', order: 0 },
  { id: 'b', parentId: 'a', order: 0 },
  { id: 'c', order: 1 },
  { id: 'm', order: 2 },
]
const durations: Record<string, number> = { b: 2, c: 3, m: 0 }
const links = [{ id: 'l1', kind: 'depends', from: { type: 'task', id: 'b' }, to: { type: 'task', id: 'c' }, origin: 'writer' }]
const result = scheduleTree(items, links, { kind: 'depends', type: 'task' }, { today: '2027-03-02', projectStart: '2027-03-01', deadline: '2027-03-12', task: (i) => ({ duration: durations[i.id] }) })
if (!result.ok) throw new Error(result.reason)

const input: TimelineInput = {
  rows: ['a', 'b', 'c', 'm'],
  items,
  tasks: result.tasks,
  links: [{ id: 'l1', from: 'b', to: 'c' }],
  zoom: 'day',
  rowHeight: 20,
  calendar: { projectStart: '2027-03-01' },
  today: '2027-03-02',
  deadline: '2027-03-12',
}

describe('timelineLayout', () => {
  it('places bars by working day, with summaries, milestones and slack', () => {
    const out = timelineLayout(input)
    expect(out.bars.map((b) => [b.id, b.row, b.kind, b.x, b.width])).toEqual([
      ['a', 0, 'summary', 0, 56],
      ['b', 1, 'task', 0, 56],
      ['c', 2, 'task', 56, 84],
      ['m', 3, 'milestone', 14, 0],
    ])
    // Ten working days to the deadline: five of work, so five to spare.
    expect(out.bars[2]!.slackWidth).toBe(5 * 28)
    expect(out.todayX).toBe(28)
    expect(out.deadlineX).toBe(10 * 28)
    expect(out.height).toBe(80)
    expect(out.arrows.map((a) => a.points)).toEqual([[[56, 30], [61, 30], [61, 40], [51, 40], [51, 50], [56, 50]]])
  })

  it('marks every day, each week or each month, without days off', () => {
    expect(timelineLayout(input).ticks.slice(4, 6).map((t) => t.date)).toEqual(['2027-03-05', '2027-03-08'])
    expect(timelineLayout({ ...input, zoom: 'week' }).ticks.map((t) => t.date)).toEqual(['2027-03-01', '2027-03-08', '2027-03-15'])
    expect(timelineLayout({ ...input, zoom: 'month' }).ticks.map((t) => t.date)).toEqual(['2027-03-01'])
  })

  it('has day numbers only without a project start', () => {
    const out = timelineLayout({ ...input, calendar: undefined, zoom: 'week' })
    expect(out.ticks.map((t) => [t.day, t.date])).toEqual([[1, undefined], [6, undefined], [11, undefined]])
    expect([out.todayX, out.deadlineX]).toEqual([undefined, undefined])
  })

  it('draws a link into a closed branch to the row that stands for it, once', () => {
    const out = timelineLayout({ ...input, rows: ['a', 'c'], links: [input.links[0]!, { id: 'l2', from: 'a', to: 'c' }] })
    expect(out.arrows.map((a) => a.link.id)).toEqual(['l1'])
    expect(out.arrows[0]!.points[0]).toEqual([56, 10])
  })

  it('leaves a far-off today out', () => {
    expect(timelineLayout({ ...input, today: '2029-01-01' }).todayX).toBeUndefined()
  })
})

describe('timelineDrag and projectDays', () => {
  it('turns pixels into whole working days', () => {
    expect(timelineDrag({ startDay: 3, duration: 2 }, 'move', 60, 28)).toEqual({ startDay: 5 })
    expect(timelineDrag({ startDay: 3, duration: 2 }, 'move', 10, 28)).toBeUndefined()
    expect(timelineDrag({ startDay: 3, duration: 2 }, 'resize', -200, 28)).toEqual({ duration: 1 })
    expect(timelineDrag({ startDay: 3, duration: 1 }, 'resize', -200, 28)).toBeUndefined()
  })

  it('numbers working days from the start', () => {
    const days = projectDays('2027-03-06')!
    expect([days.dateOf(1), days.dateOf(0), days.numberOf('2027-03-09'), days.numberOf('nonsense')]).toEqual(['2027-03-08', '2027-03-05', 2, undefined])
    expect(projectDays('2027-03-01', { workingDays: [] })).toBeUndefined()
  })
})

describe('fitting and comparing', () => {
  const tasks = { a: { startDay: 3, finishDay: 4, latestStartDay: 3, latestFinishDay: 4, duration: 2, slack: 0, critical: true, noEstimate: false, finished: false } }
  const input = { rows: ['a'], items: [{ id: 'a', order: 0 }], tasks, links: [], zoom: 'day' as const, rowHeight: 30 }

  it('takes a day width of its own', () => {
    expect(timelineLayout({ ...input, dayWidth: 5 }).bars[0]).toMatchObject({ x: 10, width: 10 })
  })

  it('says where a bar was in an earlier version and makes room for it', () => {
    const out = timelineLayout({ ...input, compare: { a: { startDay: 1, finishDay: 2 } } })
    expect(out.bars[0]).toMatchObject({ x: 56, was: { x: 0, width: 56 } })
  })
})
