// Carries one handoff (runtime/app-link) from a screen of Aielia to another. The desktop app switches screens in place, so it is held here;
// the hosted pages are separate documents (Email is on its own subdomain), so it travels in the address fragment.
import { isTauri } from '@tauri-apps/api/core'
import { handoffFragment, isHandoffFragment, readHandoffFragment, type Handoff } from '@buildaharness/runtime'
import { availableApps, webSwitchUrl, type AppId } from './app-switch'

let pending: Handoff | undefined

/** Said on the window when something is handed over inside the desktop app: a screen that is kept (Write) is already there to take it. */
export const HANDOFF_EVENT = 'aielia:handoff'

export interface SendOptions {
  env?: Record<string, unknown>
  navigate?: (url: string) => void
  desktopApp?: boolean
}

/** Whether this screen can hand something to `target`. */
export function canSend(current: AppId, target: AppId, options: SendOptions = {}): boolean {
  return availableApps(current, options).includes(target)
}

export function sendToApp(target: AppId, handoff: Handoff, appSwitch: (target: AppId) => void, options: SendOptions = {}): void {
  const { env, navigate = (url: string) => window.location.assign(url), desktopApp = isTauri() } = options
  if (desktopApp) {
    pending = handoff
    appSwitch(target)
    window.dispatchEvent(new Event(HANDOFF_EVENT))
    return
  }
  const url = webSwitchUrl(target, env)
  if (url) navigate(url + handoffFragment(handoff))
}

/**
 * What was handed to this screen, if it is the kind it takes. It stays until `clearHandoff`, so asking again gives the same. The fragment is
 * removed from the address at once, so mail text does not stay in the browser's history.
 */
export function incomingHandoff<A extends Handoff['action']>(action: A): Extract<Handoff, { action: A }> | undefined {
  const { hash, pathname, search } = window.location
  if (isHandoffFragment(hash)) {
    pending = readHandoffFragment(hash)
    window.history.replaceState(window.history.state, '', pathname + search)
  }
  return pending?.action === action ? (pending as Extract<Handoff, { action: A }>) : undefined
}

export function clearHandoff(): void {
  pending = undefined
}
