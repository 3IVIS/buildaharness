/**
 * One model key for the whole Studio session, entered once and used by every screen that calls a model (Build, Suggest cases, Ask for a
 * change, the Run screen). It lives only in memory, in the closure of the runtime's session key holder: it is never written to storage,
 * never put in the address, and is gone when the tab closes. `useStudioKey` lets a screen show whether a key is held and react when
 * another screen sets or forgets it.
 */
import { useSyncExternalStore } from 'react'
import { createSessionKeyHolder, type SessionKeyHolder } from '@buildaharness/runtime/browser'

const holder = createSessionKeyHolder()
const listeners = new Set<() => void>()
const notify = (): void => listeners.forEach((l) => l())

export const studioKey: SessionKeyHolder & { subscribe(listener: () => void): () => void } = {
  get: () => holder.get(),
  set(key: string) { holder.set(key); notify() },
  clear() { holder.clear(); notify() },
  get present() { return holder.present },
  subscribe(listener) { listeners.add(listener); return () => void listeners.delete(listener) },
}

/** Whether a key is held for this tab, kept up to date as any screen sets or forgets it. */
export function useStudioKeyHeld(): boolean {
  return useSyncExternalStore(studioKey.subscribe, () => studioKey.present, () => false)
}

// ---- Which provider the key is for: one choice for the whole session, like the key itself (held in memory, never stored) ----
type Provider = 'anthropic' | 'openai' | 'openrouter' | 'deepseek'
let providerNow: Provider = 'anthropic'
let providerChosen = false
const providerListeners = new Set<() => void>()

export const studioProvider = {
  get: (): Provider => providerNow,
  /** Whether anyone has picked one yet: until then each app keeps its own default. */
  get chosen(): boolean { return providerChosen },
  set(p: string): void {
    if (p !== 'anthropic' && p !== 'openai' && p !== 'openrouter' && p !== 'deepseek') return
    providerChosen = true
    if (p === providerNow) return
    providerNow = p
    providerListeners.forEach((l) => l())
  },
  subscribe: (l: () => void): (() => void) => { providerListeners.add(l); return () => void providerListeners.delete(l) },
}

/** The provider chosen for this tab, and a way to change it; every screen that asks for a key shows the same one. */
export function useStudioProvider(): [Provider, (p: string) => void] {
  const p = useSyncExternalStore(studioProvider.subscribe, studioProvider.get, () => 'anthropic' as Provider)
  return [p, studioProvider.set]
}
