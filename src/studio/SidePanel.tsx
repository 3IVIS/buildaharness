// A panel that opens over the workspace from the right: the workspace behind it stays mounted, so closing it leaves everything as it was.
// Its address is a hash route, so it can be bookmarked and the browser's back button closes it. Escape closes it too.
import { useEffect, useRef, type ReactNode } from 'react'

export function SidePanel({ title, closeHref = '#start', wide = false, hidden = false, children }: { title: string; /** Kept in the page but not shown, so what is running in it carries on (a run in progress). */ hidden?: boolean; closeHref?: string; /** For a panel that needs room to work in (the flow canvas): nearly the whole width. */ wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (hidden) return
    const on = (e: KeyboardEvent): void => { if (e.key === 'Escape') window.location.hash = closeHref }
    window.addEventListener('keydown', on)
    ref.current?.focus({ preventScroll: true })
    return () => window.removeEventListener('keydown', on)
  }, [closeHref, hidden])
  return (
    <div ref={ref} hidden={hidden} tabIndex={-1} className={wide ? 'side-panel side-panel--wide' : 'side-panel'} role="dialog" aria-modal="true" aria-label={title}>
      <div className="side-panel__bar"><a className="btn btn--secondary side-panel__close" href={closeHref}>Close</a></div>
      {children}
    </div>
  )
}
