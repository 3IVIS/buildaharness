import { createContext, createElement, useContext, useEffect, useRef } from 'react'
import { isTauri } from '@tauri-apps/api/core'

/**
 * The browser's Back button closes what is open before it leaves the page. One mechanism for every screen: what is open registers itself with
 * `useBackCloses`, and Back closes the topmost one.
 *
 * The history holds one extra entry for each open layer, its state numbered `aieliaBack`. An entry is added when a layer opens (which follows a
 * press, so the browser does not skip it), and taken away again when the layer is closed some other way, so that no press of Back is wasted.
 * An entry left behind (a reload, a return from another app, Forward) is reused by the next layer, or passed over by the next Back.
 * The desktop app has no Back button and is left alone.
 */
export const BACK_PANEL = 1
/** Something shown over or instead of what a panel or the main pane shows. */
export const BACK_VIEW = 2
export const BACK_DIALOG = 3

interface Layer { level: number; order: number; close: () => void }

const layers = new Set<Layer>()
let orders = 0
/** The number of the history entry the page is on. */
let at = 0
/** How many layers were open when the history was last made to match. */
let held = 0
/** Our own step back is under way: its popstate is not a press of Back. */
let returning = false
/** The page is being left or reloaded: a step back now would cancel that. */
let leaving = false
let queued = false

const numberHere = (): number => Number((window.history.state as { aieliaBack?: unknown } | null)?.aieliaBack) || 0

function match(): void {
  queued = false
  if (returning || leaving) return
  const want = layers.size
  const had = held
  held = want
  if (want > at) {
    while (at < want) window.history.pushState({ ...(window.history.state as object | null), aieliaBack: ++at }, '')
  } else if (want < had && want < at) {
    returning = true
    window.history.go(want - at)
  }
}

/**
 * After the whole of a commit, so that one layer giving way to another does not move the history, yet before anything else can happen: a
 * press of Back right after the thing opened must find its entry there.
 */
function later(): void {
  if (queued) return
  queued = true
  queueMicrotask(match)
}

function onPop(): void {
  const from = at
  at = numberHere()
  if (returning) {
    returning = false
    later()
    return
  }
  // Forward, or a change that is not ours.
  if (at >= from) return
  // Back from an entry with nothing open behind it: on to where the person was going.
  if (layers.size === 0) {
    window.history.go(-(at + 1))
    return
  }
  const top = [...layers].sort((a, b) => b.level - a.level || b.order - a.order)
  held = layers.size
  for (const layer of top.slice(0, Math.max(1, layers.size - at))) layer.close()
  // One that did not close (it asked something first) gets its entry back. Given time: the screen may not have drawn the closing yet.
  setTimeout(later, 100)
}

if (typeof window !== 'undefined') {
  at = numberHere()
  window.addEventListener('popstate', onPop)
  window.addEventListener('beforeunload', () => { leaving = true })
  window.addEventListener('pageshow', () => { leaving = false; at = numberHere() })
}

function addLayer(level: number, close: () => void): () => void {
  const layer = { level, order: ++orders, close }
  leaving = false
  layers.add(layer)
  later()
  return () => {
    layers.delete(layer)
    later()
  }
}

/** For tests: as on a page just loaded on the entry the history is at. */
export function resetBackLayers(): void {
  queued = false
  layers.clear()
  held = 0
  returning = false
  leaving = false
  at = numberHere()
}

const Scope = createContext(true)

/** What is inside counts only while it can be seen: a panel keeps its content on the page when it is closed. */
export function BackScope({ on, children }: { on: boolean; children: React.ReactNode }): React.JSX.Element {
  return createElement(Scope.Provider, { value: useContext(Scope) && on }, children)
}

/**
 * While `open`, Back calls `close` instead of leaving. `close` does what the thing's own Cancel or close button does, except that it never
 * throws away typed text and never answers "yes".
 */
export function useBackCloses(open: boolean, close: () => void, level: number = BACK_PANEL): void {
  const seen = useContext(Scope)
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open || !seen || isTauri()) return
    return addLayer(level, () => latest.current())
  }, [open, seen, level])
}
