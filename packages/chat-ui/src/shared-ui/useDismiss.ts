import { useEffect, useRef } from 'react'

/** A `<details>` that opens over the page: it closes on Escape, on a press elsewhere and when the keyboard moves out of it. */
export function useDismiss(): React.RefObject<HTMLDetailsElement> {
  const box = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const close = (): void => box.current?.removeAttribute('open')
    const outside = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !box.current?.open) return
      // Inside it the keyboard goes back to the button that opened it.
      const inside = box.current.contains(document.activeElement)
      e.preventDefault()
      close()
      if (inside) box.current.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', key)
    }
  }, [])

  return box
}
