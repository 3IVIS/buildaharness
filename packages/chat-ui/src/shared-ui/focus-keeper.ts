import { useEffect } from 'react'

// When the focused control is taken off the page by what it did (a closed panel, a deleted row, a settled question), the keyboard must not drop
// to the top of the document. Focus moves to the nearest part of the page that is still there; Tab then goes on from that place. The part
// itself is focused, not a button in it, so a second Enter cannot do something the person did not choose.
// A control that is only switched off for a moment (the message box while a reply is made) gets the focus back when it is on again.

const MARK = 'data-focus-kept'
let users = 0
let stop: (() => void) | undefined

function start(): () => void {
  let last: HTMLElement | null = null
  let chain: HTMLElement[] = []
  let waiting: HTMLElement | null = null
  const note = (target: EventTarget | null): void => {
    if (!(target instanceof HTMLElement) || target === document.body) return
    if (target.hasAttribute(MARK)) return
    if (waiting && target !== waiting) waiting = null
    last = target
    chain = []
    for (let el = target.parentElement; el && el !== document.body; el = el.parentElement) chain.push(el)
  }
  const onFocus = (e: FocusEvent): void => note(e.target)
  // A press elsewhere is the person's own move: the page takes the focus and keeps it.
  const onPress = (e: Event): void => {
    if (last && e.target instanceof Node && !last.contains(e.target)) { last = null; waiting = null }
  }
  const off = (el: HTMLElement): boolean => (el as HTMLButtonElement).disabled === true
  const nowhere = (): boolean => document.activeElement === null || document.activeElement === document.body || document.activeElement === last
  const check = (): void => {
    if (waiting) {
      if (!waiting.isConnected) waiting = null
      else if (!off(waiting)) { const back = waiting; waiting = null; if (document.activeElement === document.body || document.activeElement?.hasAttribute(MARK)) back.focus() }
    }
    if (!last || !nowhere()) return
    const gone = !last.isConnected
    if (!gone && !off(last)) return
    if (!gone) waiting = last
    last = null
    const home = chain.find((el) => el.isConnected && !el.closest('[hidden]') && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
    if (!home) return
    if (!home.hasAttribute('tabindex')) home.setAttribute('tabindex', '-1')
    home.setAttribute(MARK, '')
    home.focus({ preventScroll: true })
  }
  // After the page has settled: a component that places the focus itself goes first.
  let queued: ReturnType<typeof setTimeout> | undefined
  const later = (): void => { if (queued === undefined) queued = setTimeout(() => { queued = undefined; check() }, 0) }
  const watch = new MutationObserver(later)
  watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
  note(document.activeElement)
  document.addEventListener('focusin', onFocus)
  document.addEventListener('pointerdown', onPress, true)
  return () => {
    if (queued !== undefined) clearTimeout(queued)
    watch.disconnect()
    document.removeEventListener('focusin', onFocus)
    document.removeEventListener('pointerdown', onPress, true)
  }
}

/**
 * The keyboard is nowhere of the person's choosing: on the page, on something gone or hidden, or on the part this file parked it on. A screen
 * that knows where it should go after an action may take it from there.
 */
export function focusIsAdrift(): boolean {
  const at = document.activeElement
  return !at || at === document.body || !at.isConnected || at.hasAttribute(MARK) || at.closest('[hidden]') !== null
}

/** Mounted once however many providers ask for it. */
export function useKeepFocus(): void {
  useEffect(() => {
    if (users++ === 0) stop = start()
    return () => { if (--users === 0) stop?.() }
  }, [])
}
