import { afterEach, describe, expect, it, vi } from 'vitest'
import { canSend, clearHandoff, incomingHandoff, sendToApp } from './handoff'

const task = { action: 'new_task', title: 'Reply: lease' } as const

describe('handoff between screens', () => {
  afterEach(() => { clearHandoff(); window.history.replaceState(null, '', '/') })

  it('holds it in the desktop app and switches the screen', () => {
    const appSwitch = vi.fn()
    sendToApp('plan', task, appSwitch, { desktopApp: true })
    expect(appSwitch).toHaveBeenCalledWith('plan')
    expect(incomingHandoff('open')).toBeUndefined()
    expect(incomingHandoff('new_task')).toEqual(task)
    clearHandoff()
    expect(incomingHandoff('new_task')).toBeUndefined()
  })

  it('carries it in the fragment on the web and takes it out of the address', () => {
    const navigate = vi.fn()
    const env = { VITE_APP_URL_PLAN: 'https://myaielia.com/plan/' }
    expect(canSend('email', 'plan', { env, desktopApp: false })).toBe(true)
    expect(canSend('email', 'plan', { env: {}, desktopApp: false })).toBe(false)
    sendToApp('plan', task, vi.fn(), { env, navigate, desktopApp: false })
    const url = navigate.mock.calls[0]![0] as string
    expect(url.startsWith('https://myaielia.com/plan/#handoff=')).toBe(true)
    window.history.replaceState(null, '', url.slice(url.indexOf('#')))
    expect(incomingHandoff('new_task')).toEqual(task)
    expect(window.location.hash).toBe('')
  })
})
