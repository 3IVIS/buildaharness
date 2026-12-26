import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(cleanup)
const make = () => createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })

describe('RoutinesApp', () => {
  it('starts empty, with a chat column, and lists a routine once one is made', async () => {
    const services = make()
    render(<RoutinesApp services={services} />)
    await screen.findByText('No routine yet')
    expect(screen.getByLabelText('Message')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'New routine' })[0]!)
    await screen.findByRole('heading', { name: 'New routine' })
    expect((await services.store.list()).items.map((r) => r.on)).toEqual([false])
    fireEvent.click(screen.getByRole('button', { name: 'Routines' }))
    expect(within(screen.getByRole('list', { name: 'Routines' })).getByRole('button', { name: 'New routine' })).toBeTruthy()
    // nothing on, waiting or spent today: the status line says nothing, and the badge is the one spend figure
    expect(screen.queryByText(/waiting for you|today/)).toBeNull()
  })

  it('imports a file switched off, and says why a file that is not routines adds nothing', async () => {
    const source = make()
    render(<RoutinesApp services={source} />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'New routine' }))[0]!)
    await screen.findByRole('heading', { name: 'New routine' })
    const text = await source.store.exportItems()
    cleanup()

    const target = make()
    render(<RoutinesApp services={target} />)
    await screen.findByText('No routine yet')
    fireEvent.click(screen.getByRole('button', { name: 'Routines' }))
    const pick = (content: string) => fireEvent.change(screen.getByLabelText('Import routines'), { target: { files: [{ text: async () => content }] } })
    pick('{"kind":"something-else"}')
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Nothing was imported.*Refused/))
    pick(text)
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Imported 1, switched off/))
    expect((await target.store.list()).items.map((r) => r.on)).toEqual([false])
  })

  it('deletes everything only after a yes', async () => {
    const services = make()
    render(<RoutinesApp services={services} />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'New routine' }))[0]!)
    await screen.findByRole('heading', { name: 'New routine' })
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete all routines' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect((await services.store.list()).items).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Delete all routines' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await screen.findByText('No routine yet')
    expect((await services.store.list()).items).toEqual([])
  })
})
