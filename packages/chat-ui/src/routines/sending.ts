import { useSyncExternalStore } from 'react'
import type { WaitingStep } from '@buildaharness/runtime'
import { dropDraft, readDraft, putDraft, useDraft } from '../shared-ui/drafts'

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

/** Why the last Approve, Edit or Discard of a run did not do what was asked. */
export interface WaitingNote {
  name: string
  text: string
}

// Kept outside the screens and across reloads: the screen that asked may be gone when the answer comes.
const NOTES = 'routines:waiting-notes'
type Notes = Record<string, WaitingNote>
const none: Notes = {}

export function noteWaiting(runId: string, note: WaitingNote | undefined): void {
  const { [runId]: _old, ...rest } = readDraft<Notes>(NOTES)?.value ?? none
  const next = note ? { ...rest, [runId]: note } : rest
  if (Object.keys(next).length === 0) dropDraft(NOTES)
  else putDraft(NOTES, { base: '{}', value: next })
}

export const useWaitingNotes = (): Notes => useDraft<Notes>(NOTES, none).value

// Routines a run or test started from the screen is under way for, kept outside it for the same reason.
let running: ReadonlySet<string> = new Set()
const tellRunning = (next: ReadonlySet<string>): void => {
  running = next
  listeners.forEach((tell) => tell())
}
export const beginRunning = (routineId: string): void => tellRunning(new Set(running).add(routineId))
export const endRunning = (routineId: string): void => tellRunning(new Set([...running].filter((other) => other !== routineId)))
export const useRunning = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => running)
