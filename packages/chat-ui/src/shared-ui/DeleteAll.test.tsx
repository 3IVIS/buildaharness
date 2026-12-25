// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeleteAll } from './DeleteAll'
import { DialogProvider } from './dialogs'
import { readDraft, writeDraft } from './drafts'
import { forgetScreen } from './forget-screen'

afterEach(() => localStorage.clear())

describe('DeleteAll', () => {
  it('asks first, and deletes only after a yes', async () => {
    const onDeleteAll = vi.fn()
    render(<DialogProvider><DeleteAll label="Delete it" question="All of it?" onDeleteAll={onDeleteAll} /></DialogProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Delete it' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete it' }))
    expect(onDeleteAll).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete everything' }))
    await vi.waitFor(() => expect(onDeleteAll).toHaveBeenCalledTimes(1))
  })
})

describe('forgetScreen', () => {
  it('forgets that screen\'s unsaved text and pane widths, and no other screen\'s', () => {
    for (const app of ['plan', 'routines']) {
      writeDraft(`${app}:title`, 'typed', '')
      writeDraft(`composer:${app}`, 'typed', '')
      localStorage.setItem(`aielia.${app}.panelWidth`, '300')
      localStorage.setItem(`aielia.${app}.chatWidth`, '300')
    }
    forgetScreen('plan')
    expect(readDraft('plan:title')).toBeUndefined()
    expect(readDraft('composer:plan')).toBeUndefined()
    expect(localStorage.getItem('aielia.plan.panelWidth')).toBeNull()
    expect(localStorage.getItem('aielia.plan.chatWidth')).toBeNull()
    expect(readDraft('routines:title')).toBeDefined()
    expect(localStorage.getItem('aielia.routines.chatWidth')).toBe('300')
  })
})
