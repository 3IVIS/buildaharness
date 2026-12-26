import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailActionButtons } from './mail-actions'

afterEach(cleanup)

const folders = [
  { id: 'in', accountId: 'a', name: 'Inbox', kind: 'inbox' },
  { id: 'ar', accountId: 'a', name: 'Archive', kind: 'archive' },
  { id: 'ju', accountId: 'a', name: 'Junk', kind: 'junk' },
  { id: 'w', accountId: 'a', name: 'Work', kind: 'custom' },
]

// A closed <select> takes a new value on an arrow key, and these acted on the change: one key press snoozed or junked a mail.
describe('Snooze and More actions', () => {
  const show = () => {
    const onDo = vi.fn()
    render(<MailActionButtons can={{ move: true, trash: true } as never} folders={folders as never} here={folders[0] as never} onDo={onDo} />)
    return onDo
  }

  it('are menus: the arrows only move, and a choice is made by pressing it', async () => {
    const onDo = show()
    const user = userEvent.setup()
    expect(document.querySelector('select')).toBeNull()
    for (const name of ['Snooze', 'More actions']) {
      const opener = screen.getByLabelText(name)
      opener.focus()
      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}')
      expect(opener.closest('details')!.open).toBe(true)
      expect(onDo).not.toHaveBeenCalled()
      await user.keyboard('{Escape}')
      expect(opener.closest('details')!.open).toBe(false)
      expect(document.activeElement).toBe(opener)
    }
  })

  // The screen's own Escape closes the open message.
  it('keep Escape to themselves while open', async () => {
    show()
    const user = userEvent.setup()
    const behind = vi.fn()
    document.addEventListener('keydown', behind)
    screen.getByLabelText('Snooze').focus()
    await user.keyboard('{ArrowDown}{Escape}')
    expect(behind.mock.calls.map(([e]) => (e as KeyboardEvent).key)).not.toContain('Escape')
    await user.keyboard('{Escape}')
    expect(behind.mock.calls.map(([e]) => (e as KeyboardEvent).key)).toContain('Escape')
    document.removeEventListener('keydown', behind)
  })

  it('do what the pressed choice says, then close', async () => {
    const onDo = show()
    const user = userEvent.setup()
    const opener = screen.getByLabelText('More actions')
    await user.click(opener)
    await user.click(within(opener.closest('details')!).getByRole('button', { name: 'Move to Junk' }))
    expect(onDo.mock.calls).toEqual([[{ type: 'junk' }]])
    expect(opener.closest('details')!.open).toBe(false)
  })
})
