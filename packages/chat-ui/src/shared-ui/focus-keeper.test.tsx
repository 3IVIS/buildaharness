import { describe, it, expect } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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
