import { describe, expect, it } from 'vitest'
import type { GraphLink } from './link-graph'
import { scheduleTree, unfinishedToToday } from './schedule'
import type { ScheduleOptions, ScheduleResult, ScheduleTask } from './schedule'
import type { TreeItem } from './work-tree'

// A garden shed. March 2027: the 1st is a Monday.
type Job = TreeItem & ScheduleTask
const SCOPE = { kind: 'needs', type: 'job' }
const job = (id: string, order: number, task: ScheduleTask = {}, parentId?: string): Job => ({ id, order, ...(parentId === undefined ? {} : { parentId }), ...task })
const link = (from: string, to: string, lag?: number): GraphLink & { lag?: number } => ({
  id: `${from}>${to}`,
  kind: 'needs',
  from: { type: 'job', id: from },
  to: { type: 'job', id: to },
  origin: 'drawn',
  ...(lag === undefined ? {} : { lag }),
})
const OPTIONS: ScheduleOptions<Job> = { task: (j) => j, today: '2027-03-01', projectStart: '2027-03-01', lag: (l) => (l as { lag?: number }).lag ?? 0 }

function run(jobs: Job[], links: GraphLink[] = [], options: Partial<ScheduleOptions<Job>> = {}) {
  const result = scheduleTree(jobs, links, SCOPE, { ...OPTIONS, ...options })
  if (!result.ok) throw new Error(`refused: ${result.reason}`)
  return result
}
const span = (result: ReturnType<typeof run>, id: string) => [result.tasks[id]!.start, result.tasks[id]!.finish]

describe('scheduleTree', () => {
  it('skips weekends and holidays', () => {
    const jobs = [job('dig', 0, { duration: 4 }), job('pour', 1, { duration: 3 })]
    const plain = run(jobs, [link('dig', 'pour')])
    expect(span(plain, 'dig')).toEqual(['2027-03-01', '2027-03-04'])
    expect(span(plain, 'pour')).toEqual(['2027-03-05', '2027-03-09'])
    const off = run(jobs, [link('dig', 'pour')], { calendar: { workingDays: [1, 2, 3, 4, 5], holidays: ['2027-03-08'] } })
    expect(span(off, 'pour')).toEqual(['2027-03-05', '2027-03-10'])
    const sixDays = run(jobs, [link('dig', 'pour')], { calendar: { workingDays: [1, 2, 3, 4, 5, 6] } })
    expect(span(sixDays, 'pour')).toEqual(['2027-03-05', '2027-03-08'])
    // A project that starts on a Saturday starts work on the Monday.
    expect(span(run(jobs, [], { projectStart: '2027-02-27' }), 'dig')[0]).toBe('2027-03-01')
  })

  it('works out slack and the critical path, against the computed end or a deadline', () => {
    const jobs = [job('walls', 0, { duration: 5 }), job('paint', 1, { duration: 2 }), job('move_in', 2, { duration: 1 })]
    const links = [link('walls', 'move_in'), link('paint', 'move_in')]
    const free = run(jobs, links)
    expect(free.critical).toEqual(['walls', 'move_in'])
    expect(free.tasks.paint).toMatchObject({ slack: 3, critical: false, latestStart: '2027-03-04', latestFinish: '2027-03-05' })
    expect(free.finish).toBe('2027-03-08')
    expect(free.lateBy).toBeUndefined()

    const early = run(jobs, links, { deadline: '2027-03-04' })
    expect(early.lateBy).toBe(2)
    expect(early.tasks.walls!.slack).toBe(-2)
    expect(early.tasks.paint).toMatchObject({ slack: 1, critical: false })
    // A deadline moves nothing.
    expect(span(early, 'move_in')).toEqual(span(free, 'move_in'))
    expect(run(jobs, links, { deadline: '2027-03-12' }).critical).toEqual([])
  })

  it('applies lag, negative lag and not-before, a parent holding everything below it', () => {
    const jobs = [job('pour', 0, { duration: 1 }), job('roof', 1, { notBefore: '2027-03-10' }), job('tiles', 0, { duration: 1 }, 'roof'), job('frame', 1, { duration: 1 })]
    const result = run(jobs, [link('pour', 'frame', 3)])
    expect(span(result, 'frame')).toEqual(['2027-03-05', '2027-03-05'])
    expect(span(result, 'tiles')).toEqual(['2027-03-10', '2027-03-10'])
    expect(span(run(jobs, [link('pour', 'frame', -5)]), 'frame')[0]).toBe('2027-03-01')
  })

  it('places milestones on the day they are reached, without calling an on-time one late', () => {
    const jobs = [job('signed', 0, { duration: 0 }), job('build', 1, { duration: 5 }), job('done', 2, { duration: 0, due: '2027-03-05' }), job('party', 3, { duration: 1 })]
    const result = run(jobs, [link('signed', 'build'), link('build', 'done'), link('done', 'party')], { deadline: '2027-03-08' })
    expect(span(result, 'signed')).toEqual(['2027-03-01', '2027-03-01'])
    expect(span(result, 'done')).toEqual(['2027-03-05', '2027-03-05'])
    expect(result.tasks.done!.lateBy).toBeUndefined()
    expect(result.tasks.done!.duration).toBe(0)
    expect(span(result, 'party')).toEqual(['2027-03-08', '2027-03-08'])
    expect(result.critical).toEqual(['signed', 'build', 'done', 'party'])
    // A milestone held by a date is on that date, and one that ends the project has no slack.
    const last = run([job('open', 0, { duration: 0, notBefore: '2027-03-10' })])
    expect(span(last, 'open')).toEqual(['2027-03-10', '2027-03-10'])
    expect(last.tasks.open!.slack).toBe(0)
  })

  it('lets actual dates win over computed ones', () => {
    const jobs = [job('dig', 0, { duration: 2, actualStart: '2027-03-03', actualFinish: '2027-03-09', finished: true, due: '2027-03-05' }), job('pour', 1, { duration: 1 })]
    const result = run(jobs, [link('dig', 'pour')])
    expect(span(result, 'dig')).toEqual(['2027-03-03', '2027-03-09'])
    expect(result.tasks.dig).toMatchObject({ duration: 5, lateBy: 2, critical: false, finished: true })
    expect(span(result, 'pour')[0]).toBe('2027-03-10')
    // Started before what it needs: the record stands.
    const early = run([job('dig', 0, { duration: 2 }), job('pour', 1, { duration: 1, actualStart: '2027-03-01' })], [link('dig', 'pour')])
    expect(span(early, 'pour')[0]).toBe('2027-03-01')
  })

  it('flags late due dates and missing estimates, and never moves a task for a due date', () => {
    const jobs = [job('shed', 0, { due: '2027-03-01' }), job('dig', 0, { duration: 2, due: '2027-03-01' }, 'shed'), job('pour', 1, {}, 'shed')]
    const result = run(jobs, [link('dig', 'pour')])
    expect(result.tasks.dig).toMatchObject({ lateBy: 1, noEstimate: false, finish: '2027-03-02' })
    expect(result.tasks.pour).toMatchObject({ noEstimate: true, duration: 1, start: '2027-03-03' })
    expect(result.tasks.shed).toMatchObject({ start: '2027-03-01', finish: '2027-03-03', duration: 3, noEstimate: true, critical: true, lateBy: 2 })
    // Done, but no record of when: not called late.
    const done = run([job('dig', 0, { duration: 3, due: '2027-03-01', finished: true })])
    expect(done.tasks.dig!.lateBy).toBeUndefined()
  })

  it('leaves dropped tasks out but keeps the order they were part of', () => {
    const jobs = [job('a', 0, { duration: 2 }), job('mid', 1, { dropped: true }), job('b', 0, { duration: 9 }, 'mid'), job('c', 2, { duration: 1 })]
    const links = [link('a', 'b'), link('b', 'c')]
    const result = run(jobs, links)
    expect(Object.keys(result.tasks).sort()).toEqual(['a', 'c'])
    expect(span(result, 'c')[0]).toBe('2027-03-03')
    expect(result.ready).toEqual(['a'])
    expect(run([{ ...jobs[0]!, finished: true }, ...jobs.slice(1)], links).ready).toEqual(['c'])
  })

  it('says what can be started today', () => {
    const jobs = [job('a', 0, { finished: true }), job('b', 1), job('c', 2, { notBefore: '2027-03-09' }), job('d', 3)]
    const links = [link('a', 'b'), link('b', 'd')]
    expect(run(jobs, links).ready).toEqual(['b'])
    expect(run(jobs, links, { today: '2027-03-09' }).ready).toEqual(['b', 'c'])
  })

  it('gives day numbers without a project start, and says that dates were not applied', () => {
    const jobs = [job('a', 0, { duration: 2 }), job('b', 1, { duration: 3 })]
    const result = run(jobs, [link('a', 'b')], { projectStart: undefined })
    expect(result.tasks.b).toMatchObject({ startDay: 3, finishDay: 5 })
    expect(result.tasks.b!.start).toBeUndefined()
    expect(result.finish).toBeUndefined()
    expect(result.datesIgnored).toBe(false)
    const dated = run([job('a', 0, { duration: 2, notBefore: '2027-06-01', due: '2027-01-01' })], [], { projectStart: undefined })
    expect(dated.tasks.a).toMatchObject({ startDay: 1, finishDay: 2 })
    expect(dated.tasks.a!.lateBy).toBeUndefined()
    expect(dated.datesIgnored).toBe(true)
    expect(dated.ready).toEqual([])
  })

  it('schedules nothing in an empty plan, and changes nothing it is given', () => {
    expect(run([])).toMatchObject({ finishDay: 1, ready: [], critical: [] })
    const jobs = [job('a', 0, { duration: 2 })].map((j) => Object.freeze(j))
    expect(run(Object.freeze(jobs) as Job[]).tasks.a!.finishDay).toBe(2)
  })

  it('refuses what it cannot schedule', () => {
    const refusal = (jobs: Job[], links: GraphLink[] = [], options: Partial<ScheduleOptions<Job>> = {}) => {
      const result: ScheduleResult = scheduleTree(jobs, links, SCOPE, { ...OPTIONS, ...options })
      return result.ok ? 'ok' : result.reason
    }
    const two = [job('a', 0), job('b', 1)]
    expect(refusal(two)).toBe('ok')
    expect(refusal(two, [link('a', 'b'), link('b', 'a')])).toBe('circle')
    expect(refusal([job('a', 0), job('b', 0, {}, 'a')], [link('a', 'b')])).toBe('ancestor')
    expect(refusal([job('b', 0, {}, 'gone')])).toBe('not_a_tree')
    expect(refusal(two, [], { today: '2027-02-30' })).toBe('bad_date')
    expect(refusal([job('a', 0, { due: '9999-01-01' })])).toBe('bad_date')
    expect(refusal([job('a', 0, { duration: 1.5 })])).toBe('bad_duration')
    expect(refusal(two, [link('a', 'b', 0.5)])).toBe('bad_lag')
    expect(refusal(two, [], { calendar: { workingDays: [] } })).toBe('no_working_days')
  })

  it('schedules 1,000 tasks within two seconds', () => {
    const jobs: Job[] = []
    const links: GraphLink[] = []
    for (let p = 0; p < 50; p++) {
      jobs.push(job(`p${p}`, p))
      for (let i = 0; i < 19; i++) {
        jobs.push(job(`p${p}t${i}`, i, { duration: 1 + (i % 4) }, `p${p}`))
        if (i) links.push(link(`p${p}t${i - 1}`, `p${p}t${i}`))
      }
      if (p) links.push(link(`p${p - 1}t18`, `p${p}t0`))
    }
    expect(jobs).toHaveLength(1000)
    const started = performance.now()
    const result = run(jobs, links)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(result.critical).toHaveLength(950)
  })
})

describe('unfinished work in the past', () => {
  // Monday 1 March is the project start; today is Monday 15 March.
  const at: ScheduleOptions<Job> = { ...OPTIONS, today: '2027-03-15' }
  const chain = [job('a', 0, { duration: 3 }), job('b', 1, { duration: 2 }), job('done', 2, { duration: 1, finished: true }), job('later', 3, { notBefore: '2027-03-22' })]

  it('counts the working days since a computed finish, on unfinished work only', () => {
    const got = run(chain, [link('a', 'b')], { today: at.today })
    expect(got.tasks.a!.overdueBy).toBe(8) // finished Wed 3 March on paper
    expect(got.tasks.b!.overdueBy).toBe(6)
    expect(got.tasks.done!.overdueBy).toBeUndefined()
    expect(got.tasks.later!.overdueBy).toBeUndefined()
    // Ending today is not overdue; neither is anything without a project start.
    expect(run([job('a', 0, { duration: 3 })], [], { today: '2027-03-03' }).tasks.a!.overdueBy).toBeUndefined()
    expect(run(chain, [], { today: at.today, projectStart: undefined }).tasks.a!.overdueBy).toBeUndefined()
    // A parent takes the most of what is below it.
    expect(run([job('p', 0), job('a', 0, { duration: 1 }, 'p')], [], { today: at.today }).tasks.p!.overdueBy).toBe(10)
  })

  it('holds back only the first of each chain, and leaves started work', () => {
    expect(unfinishedToToday(chain, [link('a', 'b')], SCOPE, at)).toEqual({ move: ['a'], started: [] })
    const started = [job('s', 0, { duration: 2, actualStart: '2027-03-01' }), job('t', 1, { duration: 1 })]
    expect(unfinishedToToday(started, [link('s', 't')], SCOPE, at)).toEqual({ move: ['t'], started: ['s'] })
    // An overlap too long to carry the second task along moves it too.
    expect(unfinishedToToday([job('a', 0, { duration: 9 }), job('b', 1)], [link('a', 'b', -20)], SCOPE, { ...at, today: '2027-03-22' })).toEqual({ move: ['a', 'b'], started: [] })
  })
})

describe('the chain that sets the end', () => {
  const jobs = [job('walls', 0, { duration: 5 }), job('paint', 1, { duration: 2 }), job('move_in', 2, { duration: 1 })]
  const links = [link('walls', 'move_in'), link('paint', 'move_in')]

  it('is named also when a later deadline leaves everything with slack, with the days to spare', () => {
    const result = run(jobs, links, { deadline: '2027-03-12' })
    expect(result.critical).toEqual([])
    expect(result.driving).toEqual(['walls', 'move_in'])
    expect(result.spare).toBe(4)
    expect(run(jobs, links, { deadline: '2027-03-08' }).spare).toBe(0)
    expect(run(jobs, links, { deadline: '2027-03-04' }).spare).toBeUndefined()
    expect(run(jobs, links).spare).toBeUndefined()
  })
})
