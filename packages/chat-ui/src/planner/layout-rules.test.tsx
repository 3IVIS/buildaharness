import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveConfig } from '@buildaharness/aielia'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'
import { RoutinesApp } from '../routines/RoutinesApp'
import { createSampleRoutinesServices } from '../routines/sample-routines'

afterEach(() => { cleanup(); localStorage.clear() })

const css = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const plan = css('planner/plan.css')

// jsdom lays nothing out, so these hold the rules the narrow and short layouts depend on; the sizes themselves are checked in a browser.
describe('the Plan screen’s layout rules', () => {
  it('leaves the timeline’s chart room beside the task names', () => {
    expect(plan).toContain('.timeline__names { list-style: none; margin: 0; padding: var(--sp-6) 0 0; width: min(18rem, max(10rem, min(40%, 100% - 16rem))); flex: none; }')
    expect(plan).not.toMatch(/\.timeline__names \{ width: 62%/)
    expect(plan).toMatch(/:has\(\.timeline\) \.write__main\[data-open='true'\] \{ --panel-w: [^;]*240px[^;]*; --chat-w: [^;]*260px/)
  })

  it('makes the task panel smaller on a short window', () => {
    expect(plan).toMatch(/@media \(max-height: 820px\) \{\s*@container \(max-width: 59\.99rem\) \{\s*\.plan-dock \{ max-height: 30%/)
  })

  it('gives an empty “after” column’s room to the title', () => {
    expect(plan).toContain('minmax(0, 1fr) fit-content(6.5rem) 3rem')
  })

  it('keeps the filter box as wide as its placeholder', () => {
    expect(plan).toMatch(/\.plan-bar \.plan-filter input\[type='search'\] \{ width: 10rem; min-width: 7\.25rem/)
  })

  it('keeps the triangle of a summary drawn as a link under a finger', () => {
    expect(plan).toMatch(/summary\.write__link \{ display: list-item;/)
  })

  it('lines the menu’s tick boxes up on touch, and stops a menu above the phone’s bar', () => {
    expect(css('shared-ui/styles/everywhere.css')).toMatch(/\.outline__menu label:has\(> input\[type='checkbox'\]\) \{ justify-content: flex-start; \}/)
    expect(css('shared-ui/styles/panels.css')).toMatch(/max-width: 639px\) \{ \.outline__menu > div \{ scroll-margin-bottom: calc\(64px/)
  })
})

describe('one look for Plan and Routines', () => {
  const pair = (): void => {
    const undo = screen.getByRole('button', { name: /^Undo/ })
    expect(undo.classList.contains('write__iconbtn')).toBe(true)
    expect(undo.parentElement!.className).toBe('undo-redo')
  }

  it('Plan switches views with the shared tabs, and Undo and Redo are one pair on the outline and the timeline', async () => {
    const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
    await services.plans.create('Alpha')
    const made = (await services.plans.list())[0]!
    await services.plans.apply(made.id, [{ op: 'add_task', id: 't1', title: 'Soup' }], { by: 'person', label: 'seed' })
    render(<PlanApp services={services} />)
    for (const view of ['Outline', 'Timeline']) {
      const tab = await screen.findByRole('button', { name: view })
      fireEvent.click(tab)
      expect(tab.className).toBe('view-tabs__tab')
      pair()
      expect(screen.getByRole('button', { name: 'Redo' }).parentElement).toBe(screen.getByRole('button', { name: 'Undo' }).parentElement)
    }
  })

  it('Routines uses the same tabs and the same Undo', async () => {
    render(<RoutinesApp services={await createSampleRoutinesServices()} />)
    expect((await screen.findByRole('button', { name: 'Steps' })).className).toBe('view-tabs__tab')
    fireEvent.click(screen.getByRole('button', { name: 'Remove step 4' }))
    await screen.findByRole('button', { name: 'Undo last change' })
    pair()
  })
})
