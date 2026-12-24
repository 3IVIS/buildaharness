import { moveInMenu } from '../shared-ui/menu'
import { useDismiss } from '../shared-ui/useDismiss'

/** A row's "⋯" menu. It closes on a choice, on Escape, on a press elsewhere and when the keyboard moves out of it; the arrow keys open it and move through it. */
export function RowMenu({ label, children, summary = '⋯', keepOpen, className }: { label: string; children: React.ReactNode; /** What the button that opens it shows. */ summary?: React.ReactNode; /** For choices made in the menu, which must not close it. */ keepOpen?: boolean; className?: string }): React.JSX.Element {
  const box = useDismiss()

  function onKeyDown(e: React.KeyboardEvent<HTMLDetailsElement>): void {
    const menu = e.currentTarget
    const opener = menu.querySelector('summary')
    if (!menu.open) {
      if (e.target !== opener || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
      menu.open = true
    }
    moveInMenu(e, menu, opener)
  }

  return (
    <details ref={box} className={`outline__menu${className ? ` ${className}` : ''}`} onKeyDown={onKeyDown}>
      <summary aria-label={label}>{summary}</summary>
      <div onClick={keepOpen ? undefined : () => box.current?.removeAttribute('open')}>{children}</div>
    </details>
  )
}
