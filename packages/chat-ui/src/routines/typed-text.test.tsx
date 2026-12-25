import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices, type RoutinesServices } from './routines-services'

// What is typed into a routine is never lost to another step, tab or screen.
afterEach(cleanup)

const type = (label: string | RegExp, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }) }
async function withSteps(): Promise<RoutinesServices> {
  const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
  render(<RoutinesApp desktop services={services} />)
  fireEvent.click((await screen.findAllByRole('button', { name: 'New routine' }))[0]!)
  await screen.findByRole('heading', { name: /New routine/ })
  for (const kind of ['Fetch a page', 'Notify me']) {
    fireEvent.click(screen.getByRole('button', { name: /Add (first )?step/ }))
    fireEvent.click(screen.getByRole('button', { name: kind }))
    await screen.findByRole('button', { name: 'Save step' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  }
  return services
}
const openStep = async (name: RegExp): Promise<void> => { fireEvent.click(await screen.findByRole('button', { name })) }

describe('unsaved step edits', () => {
  it('stay over another step, the Runs tab and the screen going away, and Cancel drops them', async () => {
    const services = await withSteps()
    await openStep(/1\. Fetch a page/)
    type('Page address', 'https://example.com/a')
    await openStep(/2\. Notify me/)
    expect(screen.getByText('Unsaved changes')).toBeTruthy()
    await openStep(/1\. Fetch a page/)
    expect(screen.getByLabelText('Page address')).toHaveProperty('value', 'https://example.com/a')

    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }))
    await openStep(/1\. Fetch a page/)
    expect(screen.getByLabelText('Page address')).toHaveProperty('value', 'https://example.com/a')

    cleanup()
    render(<RoutinesApp desktop services={services} />)
    await openStep(/1\. Fetch a page/)
    expect(screen.getByLabelText('Page address')).toHaveProperty('value', 'https://example.com/a')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await openStep(/1\. Fetch a page/)
    expect(screen.getByLabelText('Page address')).toHaveProperty('value', '')
  })

  it('stay over the schedule form being left, and are gone once saved', async () => {
    const services = await withSteps()
    fireEvent.click(screen.getByRole('button', { name: 'Schedule and limits' }))
    type('Spend cap per day, US dollars', '2')
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }))
    expect(screen.getByLabelText('Spend cap per day, US dollars')).toHaveProperty('value', '2')
    fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
    await waitFor(async () => expect((await services.store.list()).items[0]!.limits.perDayUsd).toBe(2))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save schedule' })).toBeNull())
  })
})
