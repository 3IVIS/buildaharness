// A panel that opens over the workspace from the right: the workspace behind it stays mounted, so closing it leaves everything as it was.
// Its address is a hash route, so it can be bookmarked and the browser's back button closes it. Escape closes it too.
import { useEffect, useRef, type ReactNode } from 'react'

export function SidePanel({ title, closeHref = '#start', wide = false, children }: { title: string; closeHref?: string; /** For a panel that needs room to work in (the flow canvas): nearly the whole width. */ wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const on = (e: KeyboardEvent): void => { if (e.key === 'Escape') window.location.hash = closeHref }
    window.addEventListener('keydown', on)
    ref.current?.focus({ preventScroll: true })
    return () => window.removeEventListener('keydown', on)
  }, [closeHref])
  return (
    <aside ref={ref} tabIndex={-1} className={wide ? 'side-panel side-panel--wide' : 'side-panel'} role="dialog" aria-label={title}>
      <a className="btn btn--secondary side-panel__close" href={closeHref}>Close</a>
      {children}
    </aside>
  )
}
