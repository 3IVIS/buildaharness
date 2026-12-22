/**
 * The app menu: everything a person does to the app as a whole (start a new one, open or save a file, describe one in words, start from a
 * ready-made one, compare versions, import an agent) in one menu, so the bar above the canvas holds four controls, not ten. A plain
 * disclosure menu: a button that opens a list, arrow keys move in it, Escape closes it and gives focus back to the button.
 */
import { useEffect, useRef, useState } from 'react'

export interface MenuEntry {
  label: string
  /** An address to go to (a popup that has its own address), or a function to run. */
  href?: string
  onSelect?: () => void
  /** A divider is drawn above this entry. */
  separated?: boolean
}

export function AppMenu({ title, entries }: { title: string; entries: MenuEntry[] }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const close = (refocus: boolean): void => {
    setOpen(false)
    if (refocus) button.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!open) return
    const items = (): HTMLElement[] => Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    items()[0]?.focus()
    const outside = (e: PointerEvent): void => { if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.stopPropagation(); close(true); return }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      const all = items()
      const at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key, true) }
  }, [open])

  return (
    <div className="app-menu">
      <button ref={button} type="button" className="btn btn--secondary app-menu__button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="app-menu__title">{title}</span> <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul ref={list} className="app-menu__list" role="menu" aria-label="The app">
          {entries.map((e) => (
            <li key={e.label} role="none" className={e.separated ? 'app-menu__sep' : undefined}>
              {e.href !== undefined
                ? <a role="menuitem" className="app-menu__item" href={e.href} onClick={() => close(true)}>{e.label}</a>
                : <button type="button" role="menuitem" className="app-menu__item" onClick={() => { close(true); e.onSelect?.() }}>{e.label}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
