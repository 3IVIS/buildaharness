import { useState } from 'react'
import { flushSync } from 'react-dom'
import { moveInMenu } from './menu'
import { useDismiss } from './useDismiss'
import { keepInside } from './place-by'

/** A row's "⋯" menu. It closes on a choice, on Escape, on a press elsewhere and when the keyboard moves out of it; the arrow keys open it and move through it. */
export function RowMenu({ label, children, summary = '⋯', title, keepOpen, lazy, className, base = 'outline__menu', bodyClass, walkFields, onOpen }: { label: string; children: React.ReactNode; /** What the button that opens it shows. */ summary?: React.ReactNode; /** Its hover text. */ title?: string; /** For choices made in the menu, which must not close it. */ keepOpen?: boolean; /** Leaves the content out until it is first opened: for fields that would otherwise be there twice. */ lazy?: boolean; className?: string; /** The class that gives the menu its look (styles/panels.css); empty where the screen draws the whole menu itself. */ base?: string; bodyClass?: string; /** The arrows step over a list in the menu too, rather than changing its choice (Enter or Space opens it). */ walkFields?: boolean; /** It is about to be shown: the place to work out what it offers. */ onOpen?: () => void }): React.JSX.Element {
  const box = useDismiss()
  const [opened, setOpened] = useState(!lazy)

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
    if (!menu.open) {
      if (e.target !== opener || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
      menu.open = true
      flushSync(() => { setOpened(true); onOpen?.() })
    }
    moveInMenu(e, menu, opener, walkFields)
  }

  return (
    <details ref={box} className={[base, className].filter(Boolean).join(' ')} onKeyDown={onKeyDown} onToggle={(e) => { // A menu opened near the bottom of the screen is brought into view.
      const body = e.currentTarget.open && e.currentTarget.querySelector('div')
      if (body) { keepInside(body); body.scrollIntoView?.({ block: 'nearest' }) } }}>
      <summary aria-label={label} title={title} onClick={() => { setOpened(true); onOpen?.() }}>{summary}</summary>
      <div className={bodyClass} onClick={keepOpen ? undefined : (e) => {
        if (!(e.target as Element).closest('button')) return
        // The keyboard goes back to the opener; a choice that moves it elsewhere does so afterwards.
        box.current?.querySelector('summary')?.focus()
        box.current?.removeAttribute('open')
      }}>{opened && children}</div>
    </details>
  )
}
