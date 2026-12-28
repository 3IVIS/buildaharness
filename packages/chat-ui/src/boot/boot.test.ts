// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { boot, type Screen } from './boot'
import { chatComesNext } from './first-screen'
import { takePendingSend } from './pending'
import { dropDrafts, readDraft } from '../shared-ui/drafts'

const root = (): HTMLElement => document.body.appendChild(document.createElement('div'))
const type = (text: string): HTMLTextAreaElement => {
  const box = document.querySelector('textarea')!
  box.value = text
  box.dispatchEvent(new Event('input'))
  return box
}

beforeEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  sessionStorage.clear()
  dropDrafts()
  takePendingSend()
})

describe('boot', () => {
  it('keeps what is typed and sent before the chat has loaded', async () => {
    let arrive!: (screen: Screen) => void
    const mount = vi.fn()
    const done = boot(root(), () => new Promise<Screen>((resolve) => { arrive = resolve }), { composer: true })
    type('hello').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    arrive({ mount })
    await done
    expect(mount).toHaveBeenCalledOnce()
    expect(readDraft('composer:chat')?.value).toBe('hello')
    expect(takePendingSend()).toBe(true)
    expect(takePendingSend()).toBe(false)
  })

  it('says when the load failed, and Send is still wanted after trying again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    const el = root()
    const done = boot(el, () => Promise.reject(new Error('offline')), { composer: true, reload })
    type('hello')
    el.querySelector<HTMLButtonElement>('.boot__send')!.click()
    await done
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('could not be loaded')
    el.querySelector<HTMLButtonElement>('.boot__send')!.click()
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('could not be loaded')
    el.querySelector<HTMLButtonElement>('.boot__retry')!.click()
    expect(reload).toHaveBeenCalledOnce()
    expect(sessionStorage.getItem('aielia.sendOnLoad')).toBe('1')
    expect(readDraft('composer:chat')?.value).toBe('hello')
  })

  it('shows a failure without a composer too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const el = root()
    await boot(el, () => Promise.reject(new Error('offline')), { composer: false })
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    expect(el.querySelector('textarea')).toBeNull()
  })
})

describe('chatComesNext', () => {
  it('offers the message box only where the chat opens next', () => {
    expect(chatComesNext({})).toBe(false)
    expect(chatComesNext({ VITE_ASSISTANT_PROXY_URL: 'https://example.test' })).toBe(true)
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ apiKey: 'k' }))
    expect(chatComesNext({})).toBe(true)
    localStorage.setItem('aielia.key-lock', '{}')
    expect(chatComesNext({})).toBe(false)
  })
})
