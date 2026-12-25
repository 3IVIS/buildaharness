import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { webcrypto } from 'node:crypto'

// Each test is a fresh page: the lock keeps the opened keys in the module.
async function page() {
  vi.resetModules()
  const [lock, gate, settings, records] = await Promise.all([import('./key-lock'), import('./KeyLockGate'), import('./KeyLockSettings'), import('../shared-settings')])
  return { ...lock, ...gate, ...settings, ...records }
}

describe('the passphrase lock', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    // jsdom has no SubtleCrypto; a browser does.
    if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', webcrypto)
  })
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

  const key = 'aielia-write.connection'

  it('covers every page that keeps a key', async () => {
    const m = await page()
    for (const record of [m.CHAT_KEY, m.WRITE_KEY, m.PLAN_KEY, m.ROUTINES_KEY, 'aielia-email.connection']) expect(m.KEY_RECORDS).toContain(record)
  })

  it('is set from the settings, then asks before the page is built', async () => {
    localStorage.setItem(key, JSON.stringify({ provider: 'openai', apiKey: 'sk-plain' }))
    let m = await page()
    const first = render(<m.KeyLockSettings />)
    fireEvent.click(screen.getByRole('button', { name: /Lock saved keys/ }))
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'long enough' } })
    fireEvent.change(screen.getByLabelText('Repeat the passphrase'), { target: { value: 'long enougH' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lock keys' }))
    expect(screen.getByRole('alert')).toHaveTextContent('differ')
    fireEvent.change(screen.getByLabelText('Repeat the passphrase'), { target: { value: 'long enough' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lock keys' }))
    await screen.findByText(/locked with your passphrase/, undefined, { timeout: 10_000 })
    await waitFor(() => expect(localStorage.getItem(key)).not.toContain('sk-plain'))
    first.unmount()

    // the same tab goes to another screen: not asked again
    m = await page()
    const same = render(<m.KeyLockGate><p>the app</p></m.KeyLockGate>)
    await screen.findByText('the app', undefined, { timeout: 10_000 })
    expect(screen.queryByLabelText('Passphrase')).toBeNull()
    same.unmount()

    sessionStorage.clear() // a new tab
    m = await page()
    render(<m.KeyLockGate><p>the app</p></m.KeyLockGate>)
    await screen.findByLabelText('Passphrase')
    expect(screen.queryByText('the app')).toBeNull()
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'not it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert', undefined, { timeout: 10_000 })).toHaveTextContent('does not open')
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'long enough' } })
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText('the app', undefined, { timeout: 10_000 })
    expect(m.keyStorage.getItem(key)).toContain('sk-plain')
  }, 30_000)

  it('lets a person who forgot the passphrase remove the keys and go on', async () => {
    localStorage.setItem(key, JSON.stringify({ provider: 'openai', apiKey: 'sk-plain' }))
    let m = await page()
    await m.keyLock.enable('long enough')
    sessionStorage.clear()
    m = await page()
    render(<m.KeyLockGate><p>the app</p></m.KeyLockGate>)
    fireEvent.click(await screen.findByRole('button', { name: /Forget the keys/ }))
    expect(screen.getByText(/Your articles, plans, chats/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Forget the keys' }))
    expect(screen.getByText('the app')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ provider: 'openai' })
  }, 30_000)

  it('shows the page at once when no passphrase is set', async () => {
    const m = await page()
    render(<m.KeyLockGate><p>the app</p></m.KeyLockGate>)
    expect(screen.getByText('the app')).toBeInTheDocument()
  })
})
