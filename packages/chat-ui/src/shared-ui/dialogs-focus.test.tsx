import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DialogProvider, useDialogs } from './dialogs'

function Probe(): React.JSX.Element {
  const dialogs = useDialogs()
  const [menu, setMenu] = useState(false)
  return (
    <>
      <button type="button" onClick={() => void dialogs.confirm('Go on?')}>Ask</button>
      <div>
        <button type="button" aria-haspopup="true" onClick={() => setMenu(true)}>More</button>
        {menu && <ul><li><button type="button" onClick={() => { setMenu(false); void dialogs.confirm('From the menu?') }}>Item</button></li></ul>}
      </div>
    </>
  )
}

const mount = () => render(<DialogProvider><Probe /></DialogProvider>)

describe('the in-page dialogs and the keyboard', () => {
  it('keeps Tab inside, and gives the focus back to the button that asked', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    const dialog = screen.getByRole('dialog')
    for (let i = 0; i < 4; i++) {
      await user.tab()
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    }
    await user.tab({ shift: true })
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Ask' })).toHaveFocus()
  })

  it('answers Escape after a press on its text', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    await user.click(screen.getByText('Go on?'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('goes back to the menu button when the item that asked is gone', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('button', { name: 'Item' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'More' })).toHaveFocus()
  })
})

describe('the Chat screen', () => {
  // The desktop webview's confirm answers with a Promise, which reads as "yes".
  it('asks no question with the browser’s own dialogs', () => {
    expect(readFileSync(resolve(__dirname, '../App.tsx'), 'utf8')).not.toMatch(/\b(window|globalThis)\.(prompt|confirm|alert)\(/)
  })
})

describe('a dialog closed by a press beside it', () => {
  it('gives the focus back to the button that asked', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    await user.click(screen.getByRole('dialog').parentElement!)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Ask' })).toHaveFocus()
  })
})
