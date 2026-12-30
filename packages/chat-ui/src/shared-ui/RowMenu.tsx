import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { moveInMenu } from './menu'
import { useDismiss } from './useDismiss'
import { keepInside, placeBy } from './place-by'

/** A row's "⋯" menu. It closes on a choice, on Escape, on a press elsewhere and when the keyboard moves out of it; the arrow keys open it and move through it. */
export function RowMenu({ label, children, summary = '⋯', title, keepOpen, lazy, className, base = 'outline__menu', bodyClass, walkFields, onOpen, over, disabled }: { label: string; children: React.ReactNode; /** What the button that opens it shows. */ summary?: React.ReactNode; /** Its hover text. */ title?: string; /** For choices made in the menu, which must not close it. */ keepOpen?: boolean; /** Leaves the content out until it is first opened: for fields that would otherwise be there twice. */ lazy?: boolean; className?: string; /** The class that gives the menu its look (styles/panels.css); empty where the screen draws the whole menu itself. */ base?: string; bodyClass?: string; /** The arrows step over a list in the menu too, rather than changing its choice (Enter or Space opens it). */ walkFields?: boolean; /** It is about to be shown: the place to work out what it offers. */ onOpen?: () => void; /** For a button near the bottom of the screen: the menu opens over it, as wide as it is, and scrolls within what room there is. */ over?: boolean; /** The button does not open. */ disabled?: boolean }): React.JSX.Element {
  const box = useDismiss()
  const [opened, setOpened] = useState(!lazy)

  // Work that starts while it is open leaves nothing to choose from.
  useEffect(() => { if (disabled) box.current?.removeAttribute('open') }, [disabled, box])

  /** Done before it opens: the keyboard is moved into it at once, and focus on an item still out of place scrolls the screen. */
  function place(): void {
    const opener = box.current?.querySelector('summary')
    const body = box.current?.querySelector<HTMLElement>(':scope > div')
    if (!over || !opener || !body) return
    const at = placeBy(opener, opener.getBoundingClientRect().width, opener)
    for (const [name, value] of Object.entries(at)) body.style.setProperty(name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), typeof value === 'number' ? `${value}px` : value)
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDetailsElement>): void {
    const menu = e.currentTarget
    const opener = menu.querySelector('summary')
    if (e.altKey) return
    // Escape is the open menu's alone: the screen behind would take it too and close what the menu belongs to.
    if (e.key === 'Escape' && menu.open && !e.defaultPrevented) {
      e.preventDefault()
      e.stopPropagation()
      menu.open = false
      opener?.focus()
      return
    }
    if (disabled) return
    if (!menu.open) {
      if (e.target !== opener || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
      place()
      menu.open = true
      flushSync(() => { setOpened(true); onOpen?.() })
    }
    moveInMenu(e, menu, opener, walkFields)
  }

  return (
    <details ref={box} className={[base, className].filter(Boolean).join(' ')} onKeyDown={onKeyDown} onToggle={(e) => { // A menu opened near the bottom of the screen is brought into view.
      const body = e.currentTarget.open && e.currentTarget.querySelector('div')
      if (body && !over) { keepInside(body); body.scrollIntoView?.({ block: 'nearest' }) } }}>
      <summary aria-label={label} title={title} aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : undefined} onClick={(e) => {
        if (disabled) { e.preventDefault(); return }
        place()
        setOpened(true)
        onOpen?.()
      }}>{summary}</summary>
      {/* A press on an item keeps the focus where it is: WebKit would otherwise move it to the part around the menu, and select the item's words. */}
      <div className={bodyClass} onMouseDown={(e) => { if ((e.target as Element).closest('button')) e.preventDefault() }} onClick={keepOpen ? undefined : (e) => {
        if (!(e.target as Element).closest('button')) return
        // The keyboard goes back to the opener; a choice that moves it elsewhere does so afterwards.
        box.current?.querySelector('summary')?.focus()
        box.current?.removeAttribute('open')
      }}>{opened && children}</div>
    </details>
  )
}
