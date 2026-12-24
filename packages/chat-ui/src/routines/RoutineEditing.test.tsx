import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(cleanup)

async function open() {
  const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
  render(<RoutinesApp desktop services={services} />)
  fireEvent.click((await screen.findAllByRole('button', { name: 'New routine' }))[0]!)
  await screen.findByRole('heading', { name: /New routine/ })
  return { routine: async () => (await services.store.list()).items[0]! }
}
const addStep = async (kind: string) => {
  fireEvent.click(screen.getByRole('button', { name: /Add (first )?step/ }))
  fireEvent.click(screen.getByRole('button', { name: kind }))
  await screen.findByRole('button', { name: 'Save step' })
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('editing a routine', () => {
  it('adds and fills a step, then turns on only once nothing is missing, and off when it stops passing', async () => {
    const { routine } = await open()
    const turnOn = () => screen.getByRole('button', { name: 'Turn on' }) as HTMLButtonElement
    expect(turnOn().disabled).toBe(true)
    await addStep('Fetch a page')
    expect(screen.getByText('step 1 has no page address')).toBeTruthy()
    type('Page address', 'https://example.com/price')
    fireEvent.click(screen.getByRole('button', { name: 'Save step' }))
    await waitFor(() => expect(turnOn().disabled).toBe(false))
    fireEvent.click(turnOn())
    await screen.findByRole('button', { name: 'Turn off' })
    await screen.findByText(/Running from this app · 1 on/)
    expect((await routine()).on).toBe(true)

    await addStep('Notify me')
    await screen.findByText(/Switched off/)
    expect((await routine()).on).toBe(false)
  })

  it('reorders by keyboard, sets a condition from earlier steps and removes a step others use without asking, and offers to reconnect them', async () => {
    const { routine } = await open()
    const types = async () => [...(await routine()).steps].sort((a, b) => a.order - b.order).map((s) => s.type)
    await addStep('Fetch a page')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await addStep('Changed since last run?')
    type('Compares the output of', (await routine()).steps[0]!.id)
    fireEvent.click(screen.getByRole('button', { name: 'Save step' }))
    await addStep('Save a note')
    type('Only if', (await routine()).steps.find((s) => s.type === 'changed_since_last')!.id)
    fireEvent.click(screen.getByRole('button', { name: 'Save step' }))
    await screen.findByText('only if step 2 says yes')

    fireEvent.keyDown(screen.getByRole('button', { name: /3\. Save a note/ }), { key: 'ArrowUp', altKey: true })
    await screen.findByRole('button', { name: /2\. Save a note/ })
    expect(await types()).toEqual(['fetch_page', 'save_note', 'changed_since_last'])
    expect(screen.getByText(/"only if" must name an earlier step/)).toBeTruthy()

    // the note now sits before the step it asks, so put it back and remove the one it depends on
    fireEvent.keyDown(screen.getByRole('button', { name: /2\. Save a note/ }), { key: 'ArrowDown', altKey: true })
    await screen.findByRole('button', { name: /3\. Save a note/ })
    fireEvent.click(screen.getByRole('button', { name: 'Remove step 2' }))
    await screen.findByText('only if a removed step says yes (choose another)')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(/Removed "Changed since last run\?"\. Step 2 used it\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect step 2' }))
    expect(screen.getByRole('form', { name: 'Edit step 2' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await types()).toEqual(['fetch_page', 'save_note'])

    fireEvent.click(screen.getByRole('button', { name: 'Undo last change' }))
    await screen.findByText('only if step 2 says yes')
    expect(await types()).toEqual(['fetch_page', 'changed_since_last', 'save_note'])
  })

  it('saves a schedule and caps, and refuses a time zone that does not exist', async () => {
    const { routine } = await open()
    const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Schedule and limits' }))
    edit()
    type('Runs', 'weekly')
    type('Time', '07:00')
    type('Time zone', 'Europe/Berlin')
    type('Spend cap per day, US dollars', '2')
    fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
    await screen.findByText(/every Monday at 07:00 Europe\/Berlin/, { selector: '.routine-schedule' })
    expect((await routine()).limits.perDayUsd).toBe(2)

    edit()
    type('Time zone', 'Nowhere/Town')
    fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Not changed: the schedule cannot be used/)
    expect((await routine()).schedule.rule).toMatchObject({ zone: 'Europe/Berlin' })
  })
})
