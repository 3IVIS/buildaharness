import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './hint.css'

const TIP_MAX_WIDTH = 240
const EDGE = 8

/**
 * A small "?" that explains itself on hover, keyboard focus or a tap. The explanation is drawn on the page itself (not inside the row), so no
 * panel or scrolling area can clip it, and it is kept inside the window. A click is swallowed so a "?" inside a label never ticks its box.
 */
export function Hint({ text }: { text: string }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  // Whether it was open when the press began: a tap focuses (which opens) before it clicks, and that click must not close it again.
  const openAtPress = useRef(false)
  const [tip, setTip] = useState<{ left: number; top: number; above: boolean } | null>(null)

  function show(): void {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.min(TIP_MAX_WIDTH, window.innerWidth - 2 * EDGE)
    const left = Math.max(EDGE, Math.min(r.left - 6, window.innerWidth - width - EDGE))
    const above = r.bottom + 80 > window.innerHeight && r.top > 80
    setTip({ left, top: above ? r.top - 6 : r.bottom + 6, above })
  }
  const hide = (): void => setTip(null)

  useEffect(() => {
    if (!tip) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') hide() }
    window.addEventListener('keydown', onKey)
    // Moving to the "?" by keyboard scrolls its pane, after the focus that opened this: a focused "?" keeps its explanation and moves it
    // along, until it is scrolled out of sight. Otherwise a scroll closes it.
    const onScroll = (e: Event): void => {
      const anchor = ref.current
      if (!anchor || document.activeElement !== anchor) { hide(); return }
      const r = anchor.getBoundingClientRect()
      const pane = e.target instanceof Element && e.target.contains(anchor) ? e.target.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
      if (r.bottom < Math.max(0, pane.top) || r.top > Math.min(window.innerHeight, pane.bottom)) hide()
      else show()
    }
    window.addEventListener('scroll', onScroll, true)
    // A tap elsewhere closes it, also where that does not take the focus away.
    const away = (e: Event): void => { if (!ref.current?.contains(e.target as Node)) hide() }
    document.addEventListener('pointerdown', away, true)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', onScroll, true); document.removeEventListener('pointerdown', away, true) }
  }, [tip])

  return (
    <span
      ref={ref}
      className="hint"
      tabIndex={0}
      role="img"
      aria-label={text}
      // Only a mouse hovers: a finger "leaves" as soon as it is lifted.
      onPointerEnter={(e) => { if (e.pointerType !== 'touch') show() }}
      onPointerLeave={(e) => { if (e.pointerType !== 'touch') hide() }}
      onPointerDown={() => { openAtPress.current = tip !== null }}
      onFocus={show}
      onBlur={hide}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (openAtPress.current) hide(); else show(); openAtPress.current = false }}
    >
      ?
      {tip && createPortal(
        <span className="hint__tip" role="tooltip" style={{ left: tip.left, top: tip.top, maxWidth: Math.min(TIP_MAX_WIDTH, window.innerWidth - 2 * EDGE), transform: tip.above ? 'translateY(-100%)' : undefined }}>{text}</span>,
        document.body,
      )}
    </span>
  )
}
