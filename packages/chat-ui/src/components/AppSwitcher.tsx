import { useEffect, useRef, useState } from 'react'
import { ALL_APPS, APP_LABEL, BASE_APPS, availableApps, type AppId } from '../app-switch'
import './app-switcher.css'

/**
 * The small drop-down after "Aielia" in the page title: "Chat ▾" / "Write ▾". It lists both screens, marks the open one, and
 * calls onSelect for the other. Shown only where there is a place to switch to (see appSwitchHandler).
 */
export function AppSwitcher({ current, onSelect, disabled = false, apps }: { current: AppId; onSelect: (target: AppId) => void; disabled?: boolean; /** The screens to list (default: Chat, Write, Email and any other that is available). */ apps?: AppId[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e: MouseEvent): void => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Opening puts the focus on the open screen's item, so the arrow keys and Enter work at once.
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [open])

  const listed = ALL_APPS.filter((id) => (apps ? apps.includes(id) : BASE_APPS.includes(id) || availableApps(current).includes(id)))
  // The hover text always names the built-in three, and a further screen only when it is listed.
  const names = ALL_APPS.filter((id) => BASE_APPS.includes(id) || listed.includes(id)).map((id) => APP_LABEL[id])

  function close(refocus: boolean): void {
    setOpen(false)
    if (refocus) button.current?.focus()
  }

  function onMenuKey(e: React.KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); close(true); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
    items[next]?.focus()
  }

  return (
    <span className="app-switcher" ref={root}>
      <button
        type="button"
        ref={button}
        className="app-switcher__button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Switch between Aielia ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        {APP_LABEL[current]}<span className="app-switcher__caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="app-switcher__menu" role="menu" aria-label="Switch app" onKeyDown={onMenuKey}>
          {listed.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={id === current}
              className="app-switcher__item"
              onClick={() => { close(true); if (id !== current) onSelect(id) }}
            >
              <span className="app-switcher__check" aria-hidden="true">{id === current ? '✓' : ''}</span>Aielia {APP_LABEL[id]}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
