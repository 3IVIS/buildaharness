import { useDismiss } from '../shared-ui/useDismiss'

/** A row's "⋯" menu. It closes on a choice, on Escape, on a press elsewhere and when the keyboard moves out of it. */
export function RowMenu({ label, children, summary = '⋯', keepOpen, className }: { label: string; children: React.ReactNode; /** What the button that opens it shows. */ summary?: React.ReactNode; /** For choices made in the menu, which must not close it. */ keepOpen?: boolean; className?: string }): React.JSX.Element {
  const box = useDismiss()

  return (
    <details ref={box} className={`outline__menu${className ? ` ${className}` : ''}`}>
      <summary aria-label={label}>{summary}</summary>
      <div onClick={keepOpen ? undefined : () => box.current?.removeAttribute('open')}>{children}</div>
    </details>
  )
}
