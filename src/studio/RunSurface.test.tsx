import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Run, RunSurface } from './RunSurface'
import { toy } from './run-fixture'

afterEach(cleanup)

const txt = (name: string, text: string) => new File([text], name, { type: 'text/plain' })

describe('the Run panel', () => {
  it('says plainly when no template was built into this copy', () => {
    render(<RunSurface templates={[]} />)
    expect(screen.getByText(/No template was built/)).toBeTruthy()
  })

  it('adds documents, runs an action, asks before changing the tab\'s copy, and shows what happened', async () => {
    render(<Run template={toy({ keys: [] })} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'count' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(screen.getByLabelText('Add documents'), { target: { files: [txt('a.txt', 'A'), txt('b.pdf', 'x')] } })
    await waitFor(() => expect(screen.getByText('a.txt')).toBeTruthy())
    expect(screen.getByText(/b\.pdf: type \.pdf is not read/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'count' }))
    await waitFor(() => expect(screen.getByText('Counting: 1 of 1')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'remove' }))
    await waitFor(() => expect(screen.queryByLabelText('Needs your approval')).toBeTruthy())
    expect(screen.getByText(/It changes the copy of the files kept in this tab; your own folder is not touched/)).toBeTruthy()
  })

  it('holds the key for the tab and never prints it', async () => {
    render(<Run template={toy({ keys: [] })} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'count' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-secret-xyz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Forget the key' })).toBeTruthy())
    expect(document.body.innerHTML).not.toContain('sk-secret-xyz')
  })
})
