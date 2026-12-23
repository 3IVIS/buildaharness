import { useEffect, useRef } from 'react'

/** A row's "⋯" menu. It closes on a choice, on Escape, on a press elsewhere and when the keyboard moves out of it. */
export function RowMenu({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  const box = useRef<HTMLDetailsElement>(null)
  const close = (): void => box.current?.removeAttribute('open')

  useEffect(() => {
    const outside = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !box.current?.open) return
      // Inside the menu the keyboard goes back to the button that opened it.
      const inside = box.current.contains(document.activeElement)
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

  return (
    <details ref={box} className="outline__menu">
      <summary aria-label={label}>⋯</summary>
      <div onClick={close}>{children}</div>
    </details>
  )
}
