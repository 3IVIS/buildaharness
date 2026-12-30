import { useContext, useEffect, useRef } from 'react'
import { ScreenVisible } from './screen-visible'

/** While a side panel is open, Escape closes it, unless a field, a menu or a dialog has a use for the key. Focus left inside goes to its rail button. */
export function useEscapeCloses(open: boolean, main: React.RefObject<HTMLElement>, close: () => void): void {
  const latest = useRef(close)
  latest.current = close
  const visible = useContext(ScreenVisible)
  useEffect(() => {
    if (!open || !visible) return
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || window.matchMedia?.('(max-width: 639px)').matches) return
      const at = document.activeElement
      // a box to tick has a "value" of its own and no text to lose
      if (at instanceof HTMLElement && at.matches('input:not([type="checkbox"], [type="radio"]), textarea, select') && (at as HTMLInputElement).value !== '') return
      if (document.querySelector('[role="dialog"], [aria-expanded="true"][aria-haspopup], details[open] > [class*="pop"], [role="tooltip"]')) return
      const inside = main.current?.querySelector('.write__panel')?.contains(at)
      latest.current()
      if (inside) main.current?.querySelector<HTMLElement>('.write__rail [aria-pressed="true"]')?.focus()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, main, visible])
}
