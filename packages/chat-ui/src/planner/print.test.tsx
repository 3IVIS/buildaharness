import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig, type Workplan } from '@buildaharness/aielia'
import { createPlanServices } from './plan-services'
import { Graph } from './Graph'
import { Timeline } from './Timeline'
import { PAGE_WIDTH } from './usePrinting'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const css = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const print = css('planner/plan.css').split('@media print {')[1]!.split('@media (pointer: coarse)')[0]!
const printEvent = (name: 'beforeprint' | 'afterprint'): void => { act(() => { window.dispatchEvent(new Event(name)) }) }

/** Twenty tasks in a chain: far wider than a page as bars by day, and as boxes from left to right. */
async function chain(): Promise<{ services: Awaited<ReturnType<typeof createPlanServices>>; plan: Workplan }> {
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
  const made = await services.plans.create('Long')
  const done = await services.plans.apply(made.id, [
    { op: 'set_calendar', projectStart: '2027-03-01' },
    ...Array.from({ length: 20 }, (_, i) => ({ op: 'add_task' as const, id: `t${i}`, title: `Task ${i}`, duration: 5 })),
    ...Array.from({ length: 19 }, (_, i) => ({ op: 'add_link' as const, from: `t${i}`, to: `t${i + 1}` })),
  ], { by: 'person', label: 'seed' })
  if (!done.ok) throw new Error('seed refused')
  return { services, plan: (await services.plans.load(made.id))! }
}
const timeline = async () => {
  const { services, plan } = await chain()
  return render(<Timeline plan={plan} plans={services.plans} settings={services.settings} onPlan={() => {}} edit={async () => true} today="2027-03-02" />)
}
const sheet = (c: HTMLElement): number => parseFloat(c.querySelector<HTMLElement>('.timeline__sheet')!.style.width)

describe('printing the plan', () => {
  it('fits the whole timeline to the page, with its bars placed as shares of the chart, and goes back afterwards', async () => {
    const { container } = await timeline()
    const wide = sheet(container)
    expect(wide).toBeGreaterThan(PAGE_WIDTH)
    printEvent('beforeprint')
    expect(sheet(container)).toBeLessThanOrEqual(PAGE_WIDTH)
    for (const bar of container.querySelectorAll<HTMLElement>('.timeline__item')) {
      expect(bar.style.left).toContain('%')
      expect(parseFloat(bar.style.left)).toBeLessThan(100)
    }
    const ticks = [...container.querySelectorAll<HTMLElement>('.timeline__tick')].map((t) => parseFloat(t.style.left))
    const gaps = ticks.slice(1).map((x, i) => x - ticks[i]!)
    // As shares of a chart at most PAGE_WIDTH wide, a date's 66px of room is over a tenth.
    expect(Math.min(...gaps)).toBeGreaterThan(10)
    printEvent('afterprint')
    expect(sheet(container)).toBe(wide)
    expect(print).toMatch(/\.timeline__sheet, \.timeline__chart svg \{ width: 100% !important; \}/)
  })

  // Chrome moves a row to the next page as a whole; names in a list beside one tall chart came apart from their bars there.
  it('prints each name and its bar in one table row, which a page break does not split', async () => {
    const { container } = await timeline()
    printEvent('beforeprint')
    const rows = [...container.querySelectorAll('.timeline__paper tbody tr')]
    expect(rows).toHaveLength(20)
    rows.forEach((row, i) => {
      expect(row.querySelector('.timeline__title')!.textContent).toBe(`Task ${i}`)
      const bar = row.querySelectorAll<HTMLElement>('.timeline__item')
      expect(bar).toHaveLength(1)
      expect(bar[0]!.getAttribute('aria-label')).toContain(`Task ${i}:`)
    })
    expect(container.querySelector('.timeline__paper thead .timeline__axis')).not.toBeNull()
    expect(print).toMatch(/\.timeline__paper tr \{ break-inside: avoid; \}/)
    printEvent('afterprint')
    expect(container.querySelector('.timeline__paper')).toBeNull()
  })

  it('draws the whole graph at a size that fits across the page, outside its scrolling box', async () => {
    const { services, plan } = await chain()
    const { container } = render(<Graph plan={plan} plans={services.plans} settings={services.settings} onPlan={() => {}} edit={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const drawn = (): number => parseFloat((container.querySelector('.graph__canvas')!.parentElement as HTMLElement).style.width)
    const before = drawn()
    expect(before).toBeGreaterThan(PAGE_WIDTH)
    printEvent('beforeprint')
    expect(drawn()).toBeLessThanOrEqual(PAGE_WIDTH)
    printEvent('afterprint')
    expect(drawn()).toBe(before)
    expect(print).toMatch(/\.graph, \.graph__scroll \{ display: block !important;[^}]*height: auto !important;[^}]*overflow: visible !important/)
  })

  it('prints in the light palette whatever the theme', () => {
    const light = css('shared-ui/styles/base.css').match(/:root\[data-theme='light'\] \{([^}]*)\}/)![1]! + css('shared-ui/tokens.css').match(/:root\[data-theme='light'\] \{([^}]*)\}/)![1]!
    const paper = print.match(/:root:has\(:where\(\.plan-shell, \.routines\)\) \{([^}]*)\}/)?.[1] ?? ''
    for (const [, name, value] of light.matchAll(/(--[\w-]+): ([^;]+);/g)) {
      // The page itself is white.
      expect(paper).toContain(`${name}: ${name === '--bg' ? '#fff' : value};`)
    }
    expect(paper).toContain('color-scheme: light;')
  })
})

describe('Fit on the timeline', () => {
  it('follows the chart’s width while it is on', async () => {
    let width = 900
    let resized = (): void => {}
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized = cb } observe(): void {} disconnect(): void { resized = () => {} } })
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    const { container } = await timeline()
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    const wide = sheet(container)
    width = 500
    act(() => resized())
    expect(sheet(container)).toBeCloseTo((wide * 500) / 900, 0)
    fireEvent.click(screen.getByRole('button', { name: 'Days' }))
    const days = sheet(container)
    act(() => resized())
    expect(sheet(container)).toBe(days)
    spy.mockRestore()
  })
})

describe('rows and titles', () => {
  it('gives a mouse’s timeline rows the height of a two-line name', async () => {
    const { container } = await timeline()
    // Two lines of 0.85rem at 1.15 are about 31px; rows of 30px crowded them.
    expect(parseFloat(container.querySelector<HTMLElement>('.timeline__names .timeline__name')!.style.height)).toBeGreaterThanOrEqual(36)
  })

  it('wraps a long unbroken plan title', () => {
    expect(css('planner/plan.css')).toMatch(/\.plan-title \{[^}]*overflow-wrap: anywhere/)
  })
})
