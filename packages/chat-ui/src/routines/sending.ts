import { useSyncExternalStore } from 'react'
import type { WaitingStep } from '@buildaharness/runtime'

// Runs a person's yes is being carried out for, with what was shown. Kept outside the screens, so that a panel or
// screen closed and opened again cannot press a second time while the first send is on its way.
let sending: ReadonlyMap<string, WaitingStep> = new Map()
const listeners = new Set<() => void>()
const publish = (next: Map<string, WaitingStep>): void => {
  sending = next
  listeners.forEach((tell) => tell())
}
const subscribe = (tell: () => void): (() => void) => {
  listeners.add(tell)
  return () => void listeners.delete(tell)
}

/** False when that run is being sent already. Answers at once, so two presses before a redraw are one. */
export function beginSending(runId: string, shown: WaitingStep): boolean {
  if (sending.has(runId)) return false
  publish(new Map(sending).set(runId, shown))
  return true
}

export function endSending(runId: string): void {
  const next = new Map(sending)
  if (next.delete(runId)) publish(next)
}

export const useSending = (): ReadonlyMap<string, WaitingStep> => useSyncExternalStore(subscribe, () => sending)
