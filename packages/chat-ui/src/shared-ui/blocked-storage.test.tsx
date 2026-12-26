import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoutinesApp } from '../routines/RoutinesApp'
import { createRoutinesServices } from '../routines/routines-services'
import { AppHost } from './AppHost'

const denied = (): never => { throw new DOMException('The operation is insecure.', 'SecurityError') }

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('a browser that blocks or has filled site storage', () => {
  it.each(['blocked', 'full'])('Routines still works when storage is %s', async (how) => {
    if (how === 'blocked') vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied)
    else vi.spyOn(window, 'localStorage', 'get').mockReturnValue({ getItem: () => null, removeItem: () => {}, setItem: () => { throw new DOMException('quota', 'QuotaExceededError') } } as unknown as Storage)
    render(<RoutinesApp services={createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })} />)
    await screen.findByText('No routine yet')
    fireEvent.click(screen.getAllByRole('button', { name: 'New routine' })[0]!)
    await screen.findByRole('heading', { name: 'New routine' })
    // the routine now open is noted in storage just after it is shown: a throw there would take the whole screen away
    await new Promise((done) => setTimeout(done, 50))
    expect(screen.getByRole('heading', { name: 'New routine' })).toBeTruthy()
  })

  it('a screen that cannot start says to allow site storage, not the browser’s error name', async () => {
    render(<AppHost name="Plan" opening="Opening…" load={async () => denied()} onClose={() => {}}>{() => null}</AppHost>)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/Allow site storage/)
    expect(alert.textContent).not.toMatch(/SecurityError|insecure/)
  })
})
