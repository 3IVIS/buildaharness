import { t } from '../messages/shared'
import { Icon, ICON_PATHS } from './icons'
import { useButtonMenu } from './menu'
import { keepInside } from './place-by'

export interface ExportChoice<Id extends string> { id: Id; label: string; hint?: string }

/** The one way to get something out of an app: an Export button that opens the list of formats. */
/** A list opened near an edge or the bottom of the screen is moved and scrolled into view. */
const show = (list: HTMLUListElement | null): void => { if (!list) return; keepInside(list); list.scrollIntoView?.({ block: 'nearest' }) }

export function ExportMenu<Id extends string>({ choices, onExport, disabled = false, className = '', header, text, buttonClass }: {
  choices: readonly ExportChoice<Id>[]
  onExport: (id: Id) => void
  disabled?: boolean
  className?: string
  /** Shown above the formats (what is still open, an option for the export); `close` puts the menu away. */
  header?: (close: () => void) => React.ReactNode
  /** The button's words, where "Export" alone would not say of what. */
  text?: string
  /** The look of the button, where a screen's toolbar has its own. */
  buttonClass?: string
}): React.JSX.Element {
  const { open, setOpen, box, onKeyDown } = useButtonMenu()
  return (
    <div className={`export-menu ${className}`} ref={box} onKeyDown={onKeyDown}>
      <button type="button" className={buttonClass} aria-label={text ?? t('export')} title={text ?? t('export')} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}><span className="write__export-word">{text ?? t('export')}</span><span className="write__export-icon"><Icon d={ICON_PATHS.download} /></span></button>
      {open && (
        <ul className="write__menu write__menu--right" role="menu" aria-label={t('exportAs')} ref={show}>
          {header?.(() => setOpen(false))}
          {choices.map((c) => (
            <li key={c.id} role="presentation"><button type="button" role="menuitem" title={c.hint} onClick={() => { setOpen(false); onExport(c.id) }}>{c.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
