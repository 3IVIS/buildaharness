import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdjustBar } from './AdjustBar'
import { adjust } from '../test-menu'

const base = { disabled: false, checkLabel: 'Check', verifyLabel: 'Verify', onSend: vi.fn(), onAction: vi.fn() }

describe('the repository option of the chat menu', () => {
  it('shows nothing about repositories until the option is chosen, then asks for an address and runs on Enter', async () => {
    const onRepoVerify = vi.fn()
    render(<AdjustBar {...base} onRepoVerify={onRepoVerify} />)
    expect(screen.queryByLabelText('Repository address')).toBeNull()
    adjust(/against a repository/)
    await userEvent.type(screen.getByLabelText('Repository address'), 'github.com/o/r{Enter}')
    expect(onRepoVerify).toHaveBeenCalledWith('github.com/o/r')
    expect(screen.queryByLabelText('Repository address')).toBeNull()
  })
  it('lists the repositories already attached, lets one be dropped, and runs with an empty address to use them', async () => {
    const onRepoVerify = vi.fn()
    const onRemove = vi.fn()
    render(<AdjustBar {...base} repos={['o/r']} onRepoVerify={onRepoVerify} onRemoveRepo={onRemove} />)
    adjust(/against a repository/)
    await userEvent.click(screen.getByRole('button', { name: 'Stop using o/r' }))
    expect(onRemove).toHaveBeenCalledWith('o/r')
    await userEvent.type(screen.getByLabelText('Repository address'), '{Enter}')
    expect(onRepoVerify).toHaveBeenCalledWith('')
  })
  it('offers the folder button only where a folder can be chosen, and the option only when the page can verify against a repository', async () => {
    const onPick = vi.fn()
    const { rerender } = render(<AdjustBar {...base} />)
    await userEvent.click(screen.getByLabelText('Adjust or do…'))
    expect(screen.queryByRole('button', { name: 'Verify the claims against a repository' })).toBeNull()
    rerender(<AdjustBar {...base} onRepoVerify={vi.fn()} onPickRepoFolder={onPick} />)
    adjust(/against a repository/)
    await userEvent.click(screen.getByRole('button', { name: 'Use a repository folder on this computer' }))
    expect(onPick).toHaveBeenCalled()
  })
})

describe('the fill-in action', () => {
  it('runs as an action when chosen', async () => {
    const onAction = vi.fn()
    render(<AdjustBar {...base} onAction={onAction} />)
    adjust(/^Fill in the style/)
    expect(onAction).toHaveBeenCalledWith('prepare')
  })
})

describe('the adjust categories', () => {
  it('lists a few categories rather than every aspect, and sends the typed words after Enter', async () => {
    const onSend = vi.fn()
    render(<AdjustBar {...base} onSend={onSend} />)
    await userEvent.click(screen.getByLabelText('Adjust or do…'))
    expect(screen.getAllByRole('button').length).toBeLessThan(20)
    adjust('Tone and voice')
    await userEvent.type(screen.getByLabelText('How'), 'less like a press release{Enter}')
    expect(onSend).toHaveBeenCalledWith(expect.stringContaining('Adjust the article: less like a press release'))
  })
})

// A closed <select> takes a new value on an arrow key, and this one acted on the change: one key press started a paid check.
describe('the chat menu under the keyboard', () => {
  const show = (props: Partial<React.ComponentProps<typeof AdjustBar>> = {}) => {
    const onAction = vi.fn()
    const onSend = vi.fn()
    const view = render(<AdjustBar {...base} onAction={onAction} onSend={onSend} onRepoVerify={vi.fn()} {...props} />)
    return { onAction, onSend, view, opener: view.container.querySelector('summary')! }
  }

  it('starts nothing on the arrow keys, keeps Escape to itself, and starts once on Enter', async () => {
    const { onAction, opener } = show()
    const user = userEvent.setup()
    const behind = vi.fn()
    document.addEventListener('keydown', behind)
    expect(document.querySelector('select')).toBeNull()
    opener.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{End}{Home}')
    expect(opener.closest('details')!.open).toBe(true)
    expect(onAction).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(opener.closest('details')!.open).toBe(false)
    expect(document.activeElement).toBe(opener)
    expect(behind.mock.calls.map(([e]) => (e as KeyboardEvent).key)).not.toContain('Escape')
    document.removeEventListener('keydown', behind)
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onAction.mock.calls).toEqual([['check']])
    expect(opener.closest('details')!.open).toBe(false)
  })

  it('shows the category chosen, keeps what was typed when it is chosen again, and puts the box away', async () => {
    const { opener } = show()
    adjust('Tone and voice')
    expect(opener.textContent).toBe('Tone and voice')
    await userEvent.type(screen.getByLabelText('How'), 'warmer')
    adjust('Tone and voice')
    expect(screen.getByLabelText('How')).toHaveValue('warmer')
    adjust('Adjust or do…')
    expect(screen.queryByLabelText('How')).toBeNull()
    expect(opener.textContent).toBe('Adjust or do…')
  })

  it('does not open while work runs, and closes when work starts', async () => {
    const { opener, view } = show()
    await userEvent.click(opener)
    view.rerender(<AdjustBar {...base} disabled />)
    expect(opener.closest('details')!.open).toBe(false)
    expect(opener).toHaveAttribute('aria-disabled')
    await userEvent.click(opener)
    opener.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(opener.closest('details')!.open).toBe(false)
  })
})
