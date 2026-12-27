import { describe, it, expect } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { flushSync } from 'react-dom'
import { useKeepFocus } from './focus-keeper'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { DialogProvider, useDialogs } from './dialogs'

function Rows(): React.JSX.Element {
  const dialogs = useDialogs()
  const [rows, setRows] = useState(['one', 'two'])
  const [off, setOff] = useState(false)
  return (
    <section aria-label="Rows">
      {rows.map((r) => <p key={r}><button type="button" onClick={() => void dialogs.confirm(`Delete ${r}?`, { yes: 'Delete' }).then((ok) => { if (ok) setRows((all) => all.filter((x) => x !== r)) })}>Delete {r}</button></p>)}
      <button type="button" onClick={() => { setOff(true); setTimeout(() => setOff(false), 30) }} disabled={off}>Wait</button>
    </section>
  )
}

const mount = () => render(<DialogProvider><Rows /></DialogProvider>)

describe('the keyboard when a control goes away', () => {
  it('stays in the list whose row was deleted', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Delete one' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getByRole('region', { name: 'Rows' })).toHaveFocus())
    await user.tab()
    expect(screen.getByRole('button', { name: 'Delete two' })).toHaveFocus()
  })

  it('goes back to a button that was only switched off for a moment', async () => {
    const user = userEvent.setup()
    mount()
    const wait = screen.getByRole('button', { name: 'Wait' })
    await user.click(wait)
    await waitFor(() => expect(wait).toBeEnabled())
    await waitFor(() => expect(wait).toHaveFocus())
  })

  it('asks a yes-or-no question with Cancel, not No', async () => {
    const user = userEvent.setup()
    function Ask(): React.JSX.Element {
      const dialogs = useDialogs()
      return <button type="button" onClick={() => void dialogs.confirm('Go on?')}>Ask</button>
    }
    render(<DialogProvider><Ask /></DialogProvider>)
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })
})

function Page(): React.JSX.Element {
  const [shown, setShown] = useState({ tool: true, part: true })
  return (
    <DialogProvider>
      <div className="write">
        <header className="write__bar"><a href="#home">Home</a></header>
        <nav className="write__rail"><button type="button" aria-pressed="true">Settings</button></nav>
        {shown.tool && <button type="button" onClick={() => setShown((s) => ({ ...s, tool: false }))}>Gone</button>}
        {shown.part && <section aria-label="Part"><ul aria-label="List">{shown.tool ? null : <li>x</li>}</ul></section>}
        <button type="button" onClick={() => setShown((s) => ({ ...s, part: false }))}>Drop part</button>
      </div>
    </DialogProvider>
  )
}

describe('the keyboard is never left on the whole page', () => {
  it('goes to the open tab’s button when only the page frame is left', async () => {
    const user = userEvent.setup()
    render(<Page />)
    const rail = screen.getByRole('button', { name: 'Settings' })
    rail.getClientRects = () => [{}] as unknown as DOMRectList
    await user.click(screen.getByRole('button', { name: 'Gone' }))
    await waitFor(() => expect(rail).toHaveFocus())
  })
})

function Blink(): React.JSX.Element {
  useKeepFocus()
  const [off, setOff] = useState(false)
  return <button type="button" disabled={off} onClick={() => { setOff(true); queueMicrotask(() => setTimeout(() => setOff(false), 0)) }}>Save</button>
}

describe('a control off for an instant', () => {
  it('has the keyboard again even when it was on again before anyone looked', async () => {
    render(<Blink />)
    const button = screen.getByRole('button', { name: 'Save' })
    button.focus()
    await act(async () => { flushSync(() => fireEvent.click(button)) })
    button.blur()
    flushSync(() => undefined)
    // Waited for, not slept for: the keeper looks a timer task after the page changes, and on a busy machine a fixed sleep is served first.
    await waitFor(() => {
      expect(button).toBeEnabled()
      expect(button).toHaveFocus()
    })
  })
})
