// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpenRouterConnect, OpenRouterGate } from './OpenRouterConnect'
import { beginOpenRouterConnect, resetOpenRouterSession, takeOpenRouterReturn } from './openrouter-session'
import { keepOpenRouterKey, keepOpenRouterKeyForChat } from './openrouter-keep'
import { pageConnection } from './page-connection'
import { keyLock } from './key-lock'
import { ConnectionSettings } from './ConnectionSettings'
import { DialogProvider } from './dialogs'

const PENDING = 'aielia.openrouter-connect'
const connection = pageConnection('aielia-plan.connection')
const keep = keepOpenRouterKey(connection.load, connection.saveOrThrow)

/** Leaves for OpenRouter and comes back with `query`, `$state` standing for the request's own. */
async function comeBack(query: string): Promise<void> {
  let went = ''
  await beginOpenRouterConnect((url) => { went = url })
  const state = new URL(went).searchParams.get('state')!
  window.history.replaceState(null, '', '/plan/' + query.replace('$state', state))
  resetOpenRouterSession()
}
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
const gate = (k = keep) => render(<StrictMode><OpenRouterGate keep={k}><p>the app</p><OpenRouterConnect /></OpenRouterGate></StrictMode>)

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/plan/')
  resetOpenRouterSession()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Connect with OpenRouter', () => {
  it('leaves with a challenge and keeps the verifier for the return', async () => {
    let went = ''
    await beginOpenRouterConnect((url) => { went = url })
    const url = new URL(went)
    expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth')
    expect(url.searchParams.get('callback_url')).toBe(`${window.location.origin}/plan/`)
    expect(url.searchParams.get('limit')).toBe('5')
    expect(JSON.parse(sessionStorage.getItem(PENDING)!).state).toBe(url.searchParams.get('state'))
    expect(went).not.toContain(JSON.parse(sessionStorage.getItem(PENDING)!).verifier)
  })

  it('on return takes the code out of the address, exchanges it once and keeps the key with the rest of the connection', async () => {
    connection.save({ provider: 'anthropic', apiKey: 'old', searchKey: 'brave' })
    const fetched = answer(200, { key: 'sk-or-v1-new' })
    vi.stubGlobal('fetch', fetched)
    await comeBack('?code=abc&state=$state')
    gate()
    expect(window.location.search).toBe('')
    expect(await screen.findByText('OpenRouter is connected.')).toBeTruthy()
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(connection.load()).toMatchObject({ provider: 'openrouter', apiKey: 'sk-or-v1-new', searchKey: 'brave' })
    expect(sessionStorage.getItem(PENDING)).toBeNull()
    expect(screen.getByRole('link', { name: 'this key on OpenRouter' }).getAttribute('href')).toMatch(/^https:\/\/openrouter\.ai\/keys\/[0-9a-f]{64}$/)
  })

  it('keeps the key encrypted when a passphrase is set', async () => {
    await keyLock.enable('a long passphrase')
    vi.stubGlobal('fetch', answer(200, { key: 'sk-or-v1-secret' }))
    await comeBack('?code=abc&state=$state')
    gate()
    await screen.findByText('OpenRouter is connected.')
    await act(() => new Promise((r) => setTimeout(r, 200)))
    expect(connection.load()?.apiKey).toBe('sk-or-v1-secret')
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('sk-or-v1-secret')
    keyLock.forget()
  })

  it.each([
    ['?code=abc&state=orc.wrong', 'did not match'],
    ['', 'without connecting'],
    ['?error=access_denied', 'did not allow'],
  ])('says what happened and offers another try (%s)', async (query, said) => {
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)
    await comeBack(query)
    gate()
    expect(screen.getByRole('alert').textContent).toContain(said)
    expect(screen.getByRole('alert').querySelector('button')!.textContent).toBe('Connect with OpenRouter')
    expect(screen.getByText('the app')).toBeTruthy()
    expect(window.location.search).toBe('')
    expect(fetched).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a failed exchange and keeps the key that was there', async () => {
    connection.save({ provider: 'openai', apiKey: 'old' })
    vi.stubGlobal('fetch', answer(403, {}))
    await comeBack('?code=abc&state=$state')
    gate()
    expect((await screen.findByRole('alert')).textContent).toContain('10 minutes')
    expect(connection.load()?.apiKey).toBe('old')
  })

  it('leaves a page that asked for nothing alone', () => {
    window.history.replaceState(null, '', '/plan/?code=mail')
    expect(takeOpenRouterReturn()).toEqual({ kind: 'none' })
    expect(window.location.search).toBe('?code=mail')
  })

  it('is not offered by a page that does not handle the return', () => {
    render(<OpenRouterConnect />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('waits for other unsaved connection fields', () => {
    render(<OpenRouterGate keep={keep}><DialogProvider><ConnectionSettings value={{ provider: 'openrouter', apiKey: '' }} onSave={() => {}} /></DialogProvider></OpenRouterGate>)
    const button = screen.getByRole('button', { name: 'Connect with OpenRouter' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: 'Proxy address' }), { target: { value: 'https://p.test' } })
    expect(button.disabled).toBe(true)
  })

  it('switches the chat page to OpenRouter and drops another provider’s model', async () => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'anthropic', apiKey: 'a', model: 'claude-x', enableWeb: false }))
    await keepOpenRouterKeyForChat('sk-or-v1-new')
    expect(JSON.parse(localStorage.getItem('buildaharness.personal-assistant.config')!)).toEqual({ llmBackend: 'openrouter', apiKey: 'sk-or-v1-new', enableWeb: false })
  })
})
