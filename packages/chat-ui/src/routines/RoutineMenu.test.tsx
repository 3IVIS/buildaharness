import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SpendBadge } from '../shared-ui/SpendBadge'
import * as download from '../download-blob'
import { RoutinesApp } from './RoutinesApp'
import { createSampleRoutinesServices } from './sample-routines'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the routine screen on the web', () => {
  it('offers to move to the computer, keeps the other actions in a menu and lists the status', async () => {
    const saved = vi.spyOn(download, 'downloadBlob').mockImplementation(() => {})
    render(<RoutinesApp services={await createSampleRoutinesServices()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Move to my computer' }))
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'aielia-routine.json'))
    expect((await screen.findByText(/aielia routines import aielia-routine\.json/)).textContent).toContain('switched off')
    const menu = screen.getByLabelText(/^Actions for /).parentElement as HTMLElement
    for (const name of ['Test (sends nothing)', 'Run now', 'Export', 'Delete']) expect(within(menu).getByRole('button', { name })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Routines' }))
    expect(within(screen.getByRole('list', { name: 'Routines' })).getByText(/^Last run /)).toBeTruthy()
  })
})

describe('the spend box', () => {
  it('closes on Escape and on a press elsewhere', () => {
    render(<><SpendBadge usd={0} byType={[]} /><p>elsewhere</p></>)
    const box = screen.getByTitle(/Spent so far/).parentElement as HTMLDetailsElement
    box.open = true
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(box.open).toBe(false)
    box.open = true
    fireEvent.pointerDown(screen.getByText('elsewhere'))
    expect(box.open).toBe(false)
  })
})
