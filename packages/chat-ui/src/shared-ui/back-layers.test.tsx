import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACK_DIALOG, BackScope, resetBackLayers, useBackCloses } from './back-layers'
import { DialogProvider, useDialogs } from './dialogs'
import { AppShell } from './AppShell'

const number = (): number => (window.history.state as { aieliaBack?: number } | null)?.aieliaBack ?? 0
/**
 * The history settles a few timer tasks after React does (jsdom walks it in two of them, and a press can cause another walk). Waits for
 * timers in turn, not for an amount of time: one long wait expires together with the walk on a loaded machine and is served before it ends.
 * Each turn is an act of its own, so that what a press of Back closed is off the page before the next one.
 */
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))) }
const back = async (): Promise<void> => { window.history.back(); await settle() }

beforeEach(async () => {
  // A page of its own in the history, so that "Back leaves" can be seen.
  await settle()
  window.history.pushState({ page: 'before' }, '')
  window.history.pushState({ page: 'here' }, '')
  resetBackLayers()
})
afterEach(async () => { cleanup(); await settle(); vi.restoreAllMocks() })

const page = (): string => (window.history.state as { page: string }).page

function Two(): React.JSX.Element {
  const [panel, setPanel] = useState(false)
  const [dialog, setDialog] = useState(false)
  useBackCloses(panel, () => setPanel(false))
  useBackCloses(dialog, () => setDialog(false), BACK_DIALOG)
  return (
    <>
      <button type="button" onClick={() => setPanel((p) => !p)}>panel</button>
      <button type="button" onClick={() => setDialog((d) => !d)}>dialog</button>
      <output>{`${panel ? 'panel ' : ''}${dialog ? 'dialog' : ''}`}</output>
    </>
  )
}

const press = async (name: string): Promise<void> => { fireEvent.click(screen.getByRole('button', { name })); await settle() }
const open = (): string => screen.getByRole('status').textContent!.trim()

describe('Back closes what is open', () => {
  it('closes the top layer first, one for each press, and then leaves', async () => {
    render(<Two />)
    await press('panel')
    await press('dialog')
    expect(number()).toBe(2)
    await back()
    expect(open()).toBe('panel')
    await back()
    expect(open()).toBe('')
    expect(page()).toBe('here')
    await back()
    expect(page()).toBe('before')
  })

  it('leaves no dead entry when something is closed by its own button', async () => {
    render(<Two />)
    await press('panel')
    await press('dialog')
    await press('dialog')
    await press('panel')
    expect(number()).toBe(0)
    await back()
    expect(page()).toBe('before')
    expect(open()).toBe('')
  })

  it('closes the dialog first even when a panel was opened after it', async () => {
    render(<Two />)
    await press('dialog')
    await press('panel')
    await back()
    expect(open()).toBe('panel')
  })

  it('changes nothing on Forward, and passes over the entry left behind', async () => {
    render(<Two />)
    await press('panel')
    await back()
    window.history.forward()
    await settle()
    expect(open()).toBe('')
    await back()
    await settle()
    expect(page()).toBe('before')
  })

  it('reuses the entry a reload left behind, and passes over one with nothing to close', async () => {
    window.history.pushState({ page: 'here', aieliaBack: 1 }, '')
    resetBackLayers()
    render(<Two />)
    await press('panel')
    expect(number()).toBe(1)
    await press('panel')
    expect(number()).toBe(0)
    window.history.forward()
    await settle()
    await back()
    await settle()
    expect(page()).toBe('before')
  })

  it('gives the entry back to a layer that did not close', async () => {
    function Stubborn(): React.JSX.Element { useBackCloses(true, () => undefined); return <p /> }
    render(<Stubborn />)
    await settle()
    await back()
    await waitFor(() => expect(number()).toBe(1))
  })

  it('does not count what is inside a closed scope', async () => {
    function Inside(): React.JSX.Element { useBackCloses(true, () => undefined); return <p /> }
    render(<BackScope on={false}><Inside /></BackScope>)
    await settle()
    expect(number()).toBe(0)
  })

  it('answers a dialog with Cancel', async () => {
    const answered = vi.fn()
    function Ask(): React.JSX.Element {
      const dialogs = useDialogs()
      return <button type="button" onClick={() => void dialogs.confirm('Delete it?', { yes: 'Delete' }).then(answered)}>ask</button>
    }
    render(<DialogProvider><Ask /></DialogProvider>)
    await press('ask')
    await back()
    expect(answered).toHaveBeenCalledWith(false)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the shell', () => {
  const shell = (goTo?: { tab: string; rest?: boolean }): React.JSX.Element => (
    <AppShell app="routines" tabs={[{ id: 'list', label: 'List', icon: '' }]} mainTab={{ label: 'Main', icon: '' }} goTo={goTo} panel={() => <p>the list</p>}>main</AppShell>
  )
  const shown = (): string | null => document.querySelector('.write__main')!.getAttribute('data-open')

  it('closes a side panel the person opened', async () => {
    render(shell())
    await press('List')
    expect(shown()).toBe('true')
    await back()
    await waitFor(() => expect(shown()).toBe('false'))
  })

  it('leaves a panel that was there from the start', async () => {
    render(shell({ tab: 'list', rest: true }))
    await settle()
    expect(shown()).toBe('true')
    expect(number()).toBe(0)
    await back()
    expect(page()).toBe('before')
  })
})
