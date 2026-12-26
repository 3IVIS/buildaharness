import { useEffect, useRef, useState } from 'react'

const ITEMS = 'button, a[href], input, select'

/** Arrow keys that a field uses itself (moving in text, choosing in a list) are left to it; a tick box has no use for them. */
const keepsArrows = (el: Element): boolean =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio')

/**
 * Moves the keyboard through a menu's items: up and down go round, Home and End jump to the ends. `opener` is the button that
 * opens the menu and is not an item of it. Says whether the key was used.
 */
export function moveInMenu(event: { key: string; preventDefault: () => void; stopPropagation: () => void }, box: HTMLElement | null, opener?: Element | null, walkFields?: boolean): boolean {
  const { key } = event
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return false
  const focused = document.activeElement
  if (!box || (!walkFields && focused && keepsArrows(focused))) return false
  const items = Array.from(box.querySelectorAll<HTMLElement>(ITEMS)).filter((el) => el !== opener && !el.matches(':disabled'))
  const at = items.indexOf(focused as HTMLElement)
  // Home and End on the button that opens it keep their usual meaning.
  if (items.length === 0 || (at < 0 && (key === 'Home' || key === 'End'))) return false
  event.preventDefault()
  event.stopPropagation()
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
    : key === 'ArrowDown' ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1
  items[next]!.focus()
  return true
}

/**
 * A drop-down under a header button: it closes on Escape (the keyboard goes back to the button) and on a press elsewhere,
 * and the arrow keys open it and move through it. Put `box` and `onKeyDown` on the element holding the button and the list,
 * with the button first.
 */
export function useButtonMenu(): { open: boolean; setOpen: (next: boolean | ((was: boolean) => boolean)) => void; box: React.RefObject<HTMLDivElement>; onKeyDown: (e: React.KeyboardEvent) => void } {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // An arrow key pressed on the button: the item to take once the list is there.
  const wanted = useRef<string | undefined>()
  const opener = (): HTMLElement | null => box.current?.querySelector('button') ?? null

  useEffect(() => {
    if (!open) return
    const key = wanted.current
    wanted.current = undefined
    if (key) moveInMenu({ key, preventDefault: () => {}, stopPropagation: () => {} }, box.current, opener())
    const away = (e: MouseEvent): void => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      const inside = box.current?.contains(document.activeElement)
      // The key is the menu's: the panel behind reads this, and by the time it looks the menu may already be gone from the page.
      e.preventDefault()
      setOpen(false)
      if (inside) opener()?.focus()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  function onKeyDown(e: React.KeyboardEvent): void {
    if (open) { moveInMenu(e, box.current, opener()); return }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target === opener() && !opener()?.hasAttribute('disabled')) {
      e.preventDefault()
      wanted.current = e.key
      setOpen(true)
    }
  }

  return { open, setOpen, box, onKeyDown }
}
