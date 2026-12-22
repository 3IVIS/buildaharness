import { isTauri } from '@tauri-apps/api/core'
import { NEW_APP_SCREENS } from './app-screens'

/** The screens of Aielia: the chat, the article writer, the mail page, plans and routines. */
export type AppId = 'chat' | 'write' | 'email' | 'plan' | 'routines'

export const APP_LABEL: Record<AppId, string> = { chat: 'Chat', write: 'Write', email: 'Email', plan: 'Plan', routines: 'Routines' }

const ENV_KEY: Record<AppId, string> = { chat: 'VITE_APP_URL_CHAT', write: 'VITE_APP_URL_WRITE', email: 'VITE_APP_URL_EMAIL', plan: 'VITE_APP_URL_PLAN', routines: 'VITE_APP_URL_ROUTINES' }

type Env = Record<string, unknown>

/** The only other origins a build setting may name, written out in full so no pattern can match a look-alike host. */
export const SITE_ORIGINS: readonly string[] = ['https://myaielia.com', 'https://email.myaielia.com']

const PATH = /^\/(?!\/)[\w\-./]*$/
const isSwitchUrl = (raw: string): boolean => {
  if (PATH.test(raw)) return true
  const origin = SITE_ORIGINS.find((o) => raw.startsWith(`${o}/`))
  return origin !== undefined && PATH.test(raw.slice(origin.length))
}

/**
 * Where the other page lives when the app runs as hosted web pages (myaielia.com/chat and /write). The deploy workflows set
 * VITE_APP_URL_CHAT on the Write build and VITE_APP_URL_WRITE on the chat build. Only a path on the same site is accepted
 * ("/write/" or "/email/", not "//host" or a full URL), so a build setting cannot send people elsewhere. The one other form is a full https URL on
 * the Aielia sites themselves (SITE_ORIGINS): the Email page lives on its own subdomain, so it reaches Chat and Write on the main site that way.
 * Unset for every other build.
 */
export function webSwitchUrl(target: AppId, env: Env = import.meta.env as Env): string | undefined {
  const raw = env[ENV_KEY[target]]
  return typeof raw === 'string' && isSwitchUrl(raw) ? raw : undefined
}

export interface AppSwitchOptions {
  /** Desktop: switches the screen inside the app. */
  desktop?: (target: AppId) => void
  /** Web: how to go to a page. Defaults to a normal navigation. */
  navigate?: (url: string) => void
  env?: Env
  /** Defaults to the real check; tests pass a value. */
  desktopApp?: boolean
}

/**
 * The function that switches from the `current` screen to the other one, or undefined when there is nowhere to switch to
 * (a self-hosted or embedded build with no sibling page). The desktop app switches in place; the hosted pages navigate.
 */
export function appSwitchHandler(current: AppId, options: AppSwitchOptions = {}): ((target: AppId) => void) | undefined {
  const { desktop, navigate = (url: string) => window.location.assign(url), env, desktopApp = isTauri() } = options
  if (desktopApp) return desktop ? (target) => { if (target !== current) desktop(target) } : undefined
  const reachable = ALL_APPS.filter((a) => a !== current && webSwitchUrl(a, env))
  if (reachable.length === 0) return undefined
  return (target) => {
    const url = target !== current ? webSwitchUrl(target, env) : undefined
    if (url) navigate(url)
  }
}

/** The screens every build of the desktop app has. */
export const BASE_APPS: readonly AppId[] = ['chat', 'write', 'email']
export const ALL_APPS: readonly AppId[] = [...BASE_APPS, 'plan', 'routines']

/**
 * The screens the drop-down offers: on the desktop the three built-in ones and any with a screen registered (app-screens.ts); on hosted
 * pages the open one and those whose address the build names.
 */
export function availableApps(current: AppId, options: { env?: Env; desktopApp?: boolean; screens?: readonly string[] } = {}): AppId[] {
  const { env, desktopApp = isTauri(), screens = Object.keys(NEW_APP_SCREENS) } = options
  return ALL_APPS.filter((a) => a === current || (desktopApp ? BASE_APPS.includes(a) || screens.includes(a) : !!webSwitchUrl(a, env)))
}
