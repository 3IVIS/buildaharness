import { useState } from 'react'
import { flushSync } from 'react-dom'
import { moveInMenu } from '../shared-ui/menu'
import { useDismiss } from '../shared-ui/useDismiss'

/** A row's "⋯" menu. It closes on a choice, on Escape, on a press elsewhere and when the keyboard moves out of it; the arrow keys open it and move through it. */
export function RowMenu({ label, children, summary = '⋯', keepOpen, lazy, className, onOpen }: { label: string; children: React.ReactNode; /** What the button that opens it shows. */ summary?: React.ReactNode; /** For choices made in the menu, which must not close it. */ keepOpen?: boolean; /** Leaves the content out until it is first opened: for fields that would otherwise be there twice. */ lazy?: boolean; className?: string; /** It is about to be shown: the place to work out what it offers. */ onOpen?: () => void }): React.JSX.Element {
  const box = useDismiss()
  const [opened, setOpened] = useState(!lazy)

  function onKeyDown(e: React.KeyboardEvent<HTMLDetailsElement>): void {
    const menu = e.currentTarget
    const opener = menu.querySelector('summary')
    if (!menu.open) {
      if (e.target !== opener || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
      menu.open = true
      flushSync(() => { setOpened(true); onOpen?.() })
    }
    moveInMenu(e, menu, opener)
  }

  return (
    <details ref={box} className={`outline__menu${className ? ` ${className}` : ''}`} onKeyDown={onKeyDown} onToggle={(e) => { // A menu opened near the bottom of the screen is brought into view.
      if (e.currentTarget.open) e.currentTarget.querySelector('div')?.scrollIntoView?.({ block: 'nearest' }) }}>
      <summary aria-label={label} onClick={() => { setOpened(true); onOpen?.() }}>{summary}</summary>
      <div onClick={keepOpen ? undefined : (e) => {
        if (!(e.target as Element).closest('button')) return
        // The keyboard goes back to the opener; a choice that moves it elsewhere does so afterwards.
        box.current?.querySelector('summary')?.focus()
        box.current?.removeAttribute('open')
      }}>{opened && children}</div>
    </details>
  )
}
