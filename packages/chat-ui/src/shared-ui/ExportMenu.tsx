import { Icon, ICON_PATHS } from './icons'
import { useButtonMenu } from './menu'

export interface ExportChoice<Id extends string> { id: Id; label: string; hint?: string }

/** The one way to get something out of an app: an Export button that opens the list of formats. */
export function ExportMenu<Id extends string>({ choices, onExport, disabled = false, className = '', header }: {
  choices: readonly ExportChoice<Id>[]
  onExport: (id: Id) => void
  disabled?: boolean
  className?: string
  /** Shown above the formats (what is still open, an option for the export); `close` puts the menu away. */
  header?: (close: () => void) => React.ReactNode
}): React.JSX.Element {
  const { open, setOpen, box, onKeyDown } = useButtonMenu()
  return (
    <div className={`export-menu ${className}`} ref={box} onKeyDown={onKeyDown}>
      <button type="button" aria-label="Export" title="Export" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}><span className="write__export-word">Export</span><span className="write__export-icon"><Icon d={ICON_PATHS.download} /></span></button>
      {open && (
        <ul className="write__menu write__menu--right" role="menu" aria-label="Export as">
          {header?.(() => setOpen(false))}
          {choices.map((c) => (
            <li key={c.id} role="presentation"><button type="button" role="menuitem" title={c.hint} onClick={() => { setOpen(false); onExport(c.id) }}>{c.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
