// A panel that opens over the workspace from the right: the workspace behind it stays mounted, so closing it leaves everything as it was.
// Its address is a hash route, so it can be bookmarked and the browser's back button closes it. Escape closes it too. Focus moves into the
// panel when it opens and goes back to whatever opened it when it closes, so a keyboard user keeps their place.
import { useEffect, useRef, type ReactNode } from 'react'

export function SidePanel({ title, closeHref = '#start', onClose, wide = false, hidden = false, children }: { title: string; /** A panel opened from inside the page (Settings, Cases) closes with this instead of going to an address. */ onClose?: () => void; /** Kept in the page but not shown, so what is running in it carries on (a run in progress). */ hidden?: boolean; closeHref?: string; /** For a panel that needs room to work in (the flow canvas): nearly the whole width. */ wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (hidden) return
    const panel = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const on = (e: KeyboardEvent): void => { if (e.key === 'Escape') { if (onClose) onClose(); else window.location.hash = closeHref } }
    window.addEventListener('keydown', on)
    panel?.focus({ preventScroll: true })
    return () => {
      window.removeEventListener('keydown', on)
      // give focus back to what opened the panel, if it is still on the page (not the page body, and not something inside this panel)
      if (opener && opener !== document.body && document.contains(opener) && !panel?.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [closeHref, hidden, onClose])
  return (
    <div ref={ref} hidden={hidden} tabIndex={-1} className={wide ? 'side-panel side-panel--wide' : 'side-panel'} role="dialog" aria-modal="true" aria-label={title}>
      <div className="side-panel__bar">{onClose ? <button type="button" className="btn btn--secondary side-panel__close" onClick={onClose}>Close</button> : <a className="btn btn--secondary side-panel__close" href={closeHref}>Close</a>}</div>
      {children}
    </div>
  )
}
