import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { FilingView } from '@buildaharness/aielia'
import { FilingReview } from './FilingReview'
import { resetKept } from './kept'

// What is kept outside the screens would otherwise carry from one case into the next.
beforeEach(() => { resetKept() })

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
    expect(plan.textContent).toContain('nothing has been changed')
    expect(within(plan).queryByRole('button', { name: /^Move/ })).toBeNull()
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
  it('a folder can be folded and unfolded, and keeps its ticks while folded', () => {
    render(<FilingReview view={view} />)
    expect(screen.queryByLabelText('Move Mail a')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Eshops' }))
    expect(screen.queryByLabelText('Move Mail a')).toBeNull()
    expect(screen.getByText('2 of 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show Eshops' }))
    expect((screen.getByLabelText('Move Mail a') as HTMLInputElement).checked).toBe(true)
  })
  it('with many folders they start folded', () => {
    const many: FilingView = { ...view, groups: ['A', 'B', 'C', 'D', 'E'].map((n, i) => ({ folder: n, folderId: `f${i}`, isNew: false, rows: [row(`x${i}`)] })), undecidedRows: [], destinations: ['A', 'B', 'C', 'D', 'E'].map((n, i) => ({ id: `f${i}`, name: n })) }
    render(<FilingReview view={many} />)
    expect(screen.queryByLabelText('Move Mail x0')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show A' }))
    expect(screen.queryByLabelText('Move Mail x0')).toBeTruthy()
  })
  it('with a mover, confirming moves once, shows what moved and can undo', async () => {
    const mover = {
      move: vi.fn(async () => ({ moved: [{ folder: 'Eshops', messages: 2 }], total: 2, actionIds: ['act-1'] })),
      undo: vi.fn(async () => ({ restored: 2, left: 0 })),
    }
    render(<FilingReview view={view} mover={mover} />)
    fireEvent.click(screen.getByRole('button', { name: 'Review 2 moves' }))
    expect(mover.move).not.toHaveBeenCalled()
    const go = screen.getByRole('button', { name: 'Move 2 emails' })
    fireEvent.click(go)
    fireEvent.click(go)
    expect(await screen.findByText('Moved 2 messages:')).toBeTruthy()
    expect(mover.move).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText(/2 put back in the inbox/)).toBeTruthy()
    expect(mover.undo).toHaveBeenCalledWith(['act-1'])
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })
})
