import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { FilingView } from '@buildaharness/aielia'
import { FilingReview } from './FilingReview'

const row = (id: string) => ({ threadId: id, subject: `Mail ${id}`, sender: 's@x.com', reason: `why ${id}` })
const view: FilingView = {
  windowDays: 30, threads: 9, informative: 5, needAction: 4, undecided: 1, failedCalls: 0,
  destinations: [{ id: 'fin', name: 'Finance' }, { id: 'shop', name: 'Eshops' }],
  groups: [
    { folder: 'Eshops', folderId: 'shop', isNew: false, rows: [row('a'), row('b')] },
    { folder: 'Travel', isNew: true, rows: [row('c')] },
  ],
  undecidedRows: [row('d')],
}

describe('FilingReview', () => {
  it('starts with the existing-folder suggestions ticked and says how many would move', () => {
    render(<FilingReview view={view} />)
    expect((screen.getByLabelText('Move Mail a') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Move Mail c') as HTMLInputElement).checked).toBe(false)
    expect(screen.getByText(/2 selected, 2 stay in the inbox/)).toBeTruthy()
  })
  it('excluding one email changes the review, and moving stays off', () => {
    render(<FilingReview view={view} />)
    fireEvent.click(screen.getByLabelText('Move Mail b'))
    fireEvent.click(screen.getByRole('button', { name: 'Review 1 move' }))
    const plan = screen.getByRole('region', { name: 'Moves to review' })
    expect(within(plan).getByText('1 → Eshops')).toBeTruthy()
    expect(plan.textContent).toContain('3 stay in the inbox')
    expect(plan.textContent).toContain('nothing has been changed in Mail')
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }))
    expect((screen.getByLabelText('Move Mail b') as HTMLInputElement).checked).toBe(false)
  })
  it('a whole folder can be unticked, which disables the review', () => {
    render(<FilingReview view={view} />)
    fireEvent.click(screen.getByLabelText('All of Eshops'))
    expect((screen.getByRole('button', { name: /Review 0 moves/ }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('picking a folder for an email with none ticks it and plans a move there', () => {
    render(<FilingReview view={view} />)
    fireEvent.change(screen.getByLabelText('Folder for Mail d'), { target: { value: 'f:fin' } })
    expect((screen.getByLabelText('Move Mail d') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Review 3 moves' }))
    expect(screen.getByText('1 → Finance')).toBeTruthy()
  })
  it('a suggested new folder cannot be ticked and is named as not existing yet', () => {
    render(<FilingReview view={view} />)
    expect((screen.getByLabelText('Move Mail c') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(/does not exist yet/)).toBeTruthy()
  })
})
