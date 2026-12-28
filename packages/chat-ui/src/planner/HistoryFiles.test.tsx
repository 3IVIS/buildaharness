import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { exportWorkplanMarkdown, planToday, resolveConfig, workplanView } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices, type PlanServices } from './plan-services'
import { chooseSample, createSamplePlanServices, SAMPLE_MESSAGE, sampleMarkdown } from './sample-plan'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

const config = resolveConfig({}).config
const services = (memory = new InMemoryAdapter()): Promise<PlanServices> => createPlanServices(config, { memory, hostName: 'browser' })

describe('Sample', () => {
  it('opens with nothing overdue, whichever day of the week it is', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      for (let d = 1; d <= 7; d++) {
        const today = new Date(2027, 2, d, 12)
        vi.setSystemTime(today)
        const s = await createSamplePlanServices(config)
        const [row] = await s.plans.list()
        const plan = (await s.plans.load(row!.id))!
        const day = `2027-03-0${d}`
        expect(planToday(plan, workplanView(plan, day), day).overdue, today.toDateString()).toEqual([])
      }
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('History', () => {
  it('saves a version and restores it', async () => {
    const s = await services()
    const made = await s.plans.create('Alpha')
    await s.plans.apply(made.id, [{ op: 'add_task', id: 't1', title: 'Soup' }], { by: 'person', label: 'seed' })
    await s.plans.saveSnapshot(made.id, 'With soup')
    await s.plans.apply(made.id, [{ op: 'add_task', id: 't2', title: 'Bread' }], { by: 'person', label: 'add bread' })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'History' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Restore With soup' }))
    expect(await screen.findByRole('button', { name: 'Restore Before a restore' })).toBeTruthy()
    expect((await s.plans.load(made.id))!.tasks.map((t) => t.title)).toEqual(['Soup'])
    expect(within(screen.getByRole('list', { name: 'Changes' })).getByText(/^Restored a version on /)).toBeTruthy()
  })
})

describe('Import, export and delete all', () => {
  const file = (name: string, text: string) => Object.assign(new File([text], name), { text: async () => text })

  it('imports a file as a new plan, and refuses a bad one whole', async () => {
    const s = await services()
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plans' }))
    const pick = (f: File) => fireEvent.change(screen.getByLabelText('Plan file'), { target: { files: [f] } })
    pick(file('bad.json', '{'))
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing was imported')
    expect(await s.plans.list()).toEqual([])
    pick(file('move.md', sampleMarkdown()))
    await waitFor(async () => expect((await s.plans.list()).map((r) => r.title)).toEqual(['Office move']))
  })

  it('exports the open plan under its title', async () => {
    const s = await services()
    await s.plans.create('My: plan')
    const names: string[] = []
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plans' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'CSV (.csv)' }))
    expect(names).toEqual(['My plan.csv'])
    click.mockRestore()
  })

  it('exports the milestones, due dates and deadline as a calendar file', async () => {
    const s = await services(new InMemoryAdapter({ scope: 'thread', namespace: `plan-ics-${Math.random()}` }))
    const { id } = await s.plans.create('Move')
    await s.plans.apply(id, [{ op: 'set_calendar', projectStart: '2027-03-01', deadline: '2027-03-31' }], { by: 'person', label: 'dates' })
    const files: Blob[] = []
    const names: string[] = []
    URL.createObjectURL = vi.fn((b) => { files.push(b as Blob); return 'blob:x' })
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plans' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Calendar (.ics)' }))
    expect(names).toEqual(['Move.ics'])
    const text = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(r.result as string); r.readAsText(files[0]!) })
    expect(text).toContain('SUMMARY:Deadline: Move')
    click.mockRestore()
  })

  it('exports the plan as a web page to read, and offers PDF and Word', async () => {
    const s = await services(new InMemoryAdapter({ scope: 'thread', namespace: `plan-html-${Math.random()}` }))
    const { id } = await s.plans.create('Move')
    await s.plans.apply(id, [{ op: 'add_task', id: 't1', title: 'Book | the movers', duration: 2 }], { by: 'person', label: 'start' })
    const files: Blob[] = []
    const names: string[] = []
    URL.createObjectURL = vi.fn((b) => { files.push(b as Blob); return 'blob:x' })
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plans' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Export' }))
    const offered = screen.getAllByRole('menuitem').map((m) => m.textContent)
    expect(offered).toEqual(expect.arrayContaining(['PDF (through Print)', 'Word (.docx)', 'Web page (.html)', 'Markdown (.md)', 'JSON (.json)']))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Web page (.html)' }))
    await waitFor(() => expect(names).toEqual(['Move.html']))
    const text = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(r.result as string); r.readAsText(files[0]!) })
    expect(text).toContain('<h1>Move</h1>')
    expect(text).toContain('<table>')
    expect(text).toContain('Book | the movers')
    click.mockRestore()
  })

  it('deletes everything only after a yes', async () => {
    const memory = new InMemoryAdapter()
    const s = await services(memory)
    await s.plans.create('Alpha')
    await s.settings.setSetting('planner:chat-mode', 'answer')
    const onDeleted = vi.fn()
    render(<PlanApp services={s} onDeleted={onDeleted} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all Plan data' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete everything' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(await s.plans.list()).toEqual([])
    expect(await s.settings.getSetting('planner:chat-mode')).toBeFalsy()
    expect(await screen.findByRole('button', { name: 'New plan' })).toBeTruthy()
  })
})

describe('Sample plan', () => {
  it('opens a scheduled office move that no model answers for', async () => {
    const s = await createSamplePlanServices(config)
    const [ref] = await s.plans.list()
    const plan = (await s.plans.load(ref!.id))!
    expect(plan.title).toBe('Office move')
    expect(workplanView(plan, '2026-05-01').schedule.ok).toBe(true)
    expect(exportWorkplanMarkdown(plan)).toContain('lag 2')
    await expect(s.connection.llm.callChatStructured([] as never, {} as never)).rejects.toThrow(SAMPLE_MESSAGE)
    render(<PlanApp services={s} notice={<p>Sample.</p>} />)
    expect(await screen.findByText('Sample.')).toBeTruthy()
    expect(await screen.findByText('Office move')).toBeTruthy()
  })

  it('is what a visitor with no key and no plans sees, and nobody else', async () => {
    const own = await services()
    expect((await chooseSample(own, config, false)).sample).toBe(true)
    expect(await own.plans.list()).toEqual([])
    expect((await chooseSample(own, config, true)).sample).toBe(false)
    await own.plans.create('Mine')
    expect((await chooseSample(own, config, false)).sample).toBe(false)
  })
})
