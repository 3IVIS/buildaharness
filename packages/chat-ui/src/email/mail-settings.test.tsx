import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MailSettings } from './MailSettings'

afterEach(() => { cleanup() })

const privacy = { aieliaMayRead: true, excludedFolders: ['Legal'], excludedSenders: [] }
const accounts = [{ id: 'a1', address: 'me@example.org', provider: 'gmail', privacy }]
const perms = { organiseWithoutAsking: false }

describe('MailSettings', () => {
  it('switching an account off is reported and saved', () => {
    const onPrivacy = vi.fn()
    render(<MailSettings accounts={accounts} permissions={perms} onPrivacy={onPrivacy} onPermissions={vi.fn()} onDisconnect={vi.fn()} onDeleteAll={vi.fn()} />)
    fireEvent.click(screen.getByLabelText(/may read this account/))
    expect(onPrivacy).toHaveBeenCalledWith('a1', { ...privacy, aieliaMayRead: false })
  })

  it('exclusions and the spend cap are saved', () => {
    const onPrivacy = vi.fn(); const onPerms = vi.fn()
    render(<MailSettings accounts={accounts} permissions={perms} onPrivacy={onPrivacy} onPermissions={onPerms} onDisconnect={vi.fn()} onDeleteAll={vi.fn()} />)
    const f = screen.getByLabelText('Excluded folders for me@example.org')
    fireEvent.change(f, { target: { value: 'Legal, Medical' } }); fireEvent.blur(f)
    expect(onPrivacy).toHaveBeenCalledWith('a1', { ...privacy, excludedFolders: ['Legal', 'Medical'] })
    const cap = screen.getByLabelText('Spending cap')
    fireEvent.change(cap, { target: { value: '5' } }); fireEvent.blur(cap)
    expect(onPerms).toHaveBeenCalledWith({ organiseWithoutAsking: false, spendCapUsd: 5 })
  })

  it('disconnect asks first, then shows how to revoke the grant', async () => {
    const onDisconnect = vi.fn().mockResolvedValue({ accountId: 'a1', removed: [], revoke: { where: 'your Google Account', url: 'https://myaccount.google.com/permissions', steps: 'Choose Remove access.' } })
    render(<MailSettings accounts={accounts} permissions={perms} onPrivacy={vi.fn()} onPermissions={vi.fn()} onDisconnect={onDisconnect} onDeleteAll={vi.fn()} />)
    fireEvent.click(screen.getByText('Disconnect me@example.org'))
    expect(onDisconnect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await screen.findByText(/until you remove it there/)
    expect(onDisconnect).toHaveBeenCalledWith('a1')
    expect(screen.getByText('Choose Remove access.')).toBeTruthy()
  })

  it('delete all data needs a confirmation and then runs once', async () => {
    const onDeleteAll = vi.fn().mockResolvedValue(undefined)
    render(<MailSettings accounts={accounts} permissions={perms} onPrivacy={vi.fn()} onPermissions={vi.fn()} onDisconnect={vi.fn()} onDeleteAll={onDeleteAll} />)
    fireEvent.click(screen.getByText('Delete all data'))
    expect(onDeleteAll).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByText('Delete all data'))
    fireEvent.click(screen.getByText('Delete everything'))
    await waitFor(() => expect(onDeleteAll).toHaveBeenCalledTimes(1))
    await screen.findByText(/was deleted/)
  })

  it('offers the review window and reports a change, with a cost note for the long windows', () => {
    const onWin = vi.fn()
    const acc = [{ ...accounts[0]!, reviewWindow: 30 as const }]
    const { rerender } = render(<MailSettings accounts={acc} permissions={perms} onPrivacy={vi.fn()} onPermissions={vi.fn()} onReviewWindow={onWin} onDisconnect={vi.fn()} onDeleteAll={vi.fn()} />)
    const sel = screen.getByLabelText(/Review window for/)
    expect(Array.from((sel as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Last 7 days', 'Last 30 days', 'Last 90 days', 'Last 365 days', 'All messages'])
    fireEvent.change(sel, { target: { value: 'all' } })
    expect(onWin).toHaveBeenCalledWith(acc[0]!.id, 'all')
    expect(screen.queryByText(/more mail to download/)).toBeNull()
    rerender(<MailSettings accounts={[{ ...acc[0]!, reviewWindow: 'all' }]} permissions={perms} onPrivacy={vi.fn()} onPermissions={vi.fn()} onReviewWindow={onWin} onDisconnect={vi.fn()} onDeleteAll={vi.fn()} />)
    expect(screen.getByText(/more mail to download/)).toBeTruthy()
  })
})
