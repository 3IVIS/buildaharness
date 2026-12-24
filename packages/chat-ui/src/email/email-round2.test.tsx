// Defects from the second round of trying the Email screen: the settings sheet, the To do menu's keys, the narrow reader and a long mail's height.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ScoredTodo } from '@buildaharness/aielia'
import { EmailLayout } from './EmailLayout'
import { SettingsSheet } from './SettingsSheet'
import { TodoView } from './TodoView'
import { frameHeight } from './reader-frame'
import { sanitizeMailText } from './reader-html'

const original = window.matchMedia
const width = (px: number): void => {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= px, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true })
}
afterEach(() => { cleanup(); window.matchMedia = original })

describe('a narrow mail pane', () => {
  it('gives the open message the whole pane, with the way back, and no arrow while the list shows', () => {
    width(768)
    const layout = (open: boolean) => <EmailLayout readerOpen={open} folders={<p>folders</p>} list={<p>list</p>} reader={<p>reader</p>} />
    // 768 less nothing is wide enough before measuring, so use a width that is not.
    width(700)
    const { rerender } = render(layout(false))
    const list = (): HTMLElement => document.querySelector('.email__list') as HTMLElement
    expect(list().hidden).toBe(false)
    expect(screen.queryByRole('button', { name: 'Back to the list' })).toBeNull()
    rerender(layout(true))
    expect(list().hidden).toBe(true)
    expect(screen.getByRole('button', { name: 'Back to the list' })).toBeTruthy()
  })
})

describe('a long mail', () => {
  it('is given its whole height, so only the reader scrolls', () => {
    const text = 'A line of the minutes.\n'.repeat(400)
    expect(frameHeight(text, sanitizeMailText(text), 400)).toBeGreaterThan(400 * 23)
  })
})

describe('the settings sheet', () => {
  it('takes the keyboard, closes on Escape or its button, and gives the keyboard back', () => {
    const onClose = vi.fn()
    const opener = document.body.appendChild(document.createElement('button'))
    opener.focus()
    const { unmount } = render(<SettingsSheet onClose={onClose}><p>settings</p></SettingsSheet>)
    const close = screen.getByRole('button', { name: 'Close settings' })
    expect(document.activeElement).toBe(close)
    // The page's own Escape (close the open message) does not also run.
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    fireEvent.keyDown(close, { key: 'Escape' })
    window.removeEventListener('keydown', behind)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(behind).not.toHaveBeenCalled()
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(2)
    unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})

describe('the To do menu', () => {
  const item = (id: string, group: ScoredTodo['group']): ScoredTodo => ({ id, title: id, group, reason: 'r', status: 'open', threadId: id } as unknown as ScoredTodo)
  it('is walked with the arrow keys, which do not change the group', () => {
    const onMove = vi.fn()
    render(<TodoView items={[item('one', 'do_now')]} onMove={onMove} onNotUrgent={() => undefined} />)
    const summary = screen.getByLabelText('Actions for one')
    fireEvent.keyDown(summary, { key: 'ArrowDown' })
    const select = screen.getByLabelText('Move one')
    expect(document.activeElement).toBe(select)
    fireEvent.keyDown(select, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Not urgent: one' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(select)
    expect(onMove).not.toHaveBeenCalled()
  })
  it('leaves the keyboard on the item, or the next one when it is gone', () => {
    const view = (items: ScoredTodo[]) => <TodoView items={items} onMove={() => undefined} onNotUrgent={() => undefined} />
    const { rerender } = render(view([item('one', 'do_now'), item('two', 'do_now')]))
    fireEvent.change(screen.getByLabelText('Move one'), { target: { value: 'schedule' } })
    rerender(view([item('one', 'schedule'), item('two', 'do_now')]))
    expect(document.activeElement).toBe(screen.getByLabelText('Actions for one'))
    fireEvent.click(screen.getByRole('button', { name: 'Not urgent: two' }))
    rerender(view([item('one', 'schedule')]))
    expect(document.activeElement).toBe(screen.getByLabelText('Actions for one'))
  })
})

describe('what is shown of a sender', () => {
  it('is never cut off', () => {
    const rule = /\.mail-reader__from \{([^}]*)\}/.exec(readFileSync(join(__dirname, 'email.css'), 'utf8'))![1]!
    expect(rule).not.toMatch(/ellipsis|nowrap|hidden/)
    expect(rule).toContain('overflow-wrap: anywhere')
  })
})
