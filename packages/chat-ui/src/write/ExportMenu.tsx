import { useEffect, useRef, useState } from 'react'
import { DOCUMENT_FORMATS, type DocumentFormat } from '@buildaharness/runtime'

/** `copy` puts the formatted article on the clipboard instead of making a file. */
export type ExportFormat = DocumentFormat | 'copy' | 'backup'

const CHOICES: { id: ExportFormat; label: string; hint: string }[] = [
  ...DOCUMENT_FORMATS.map((f) => ({ id: f.id as ExportFormat, label: f.label, hint: 'The article text only' })),
  { id: 'copy', label: 'Copy formatted', hint: 'The article text with its headings and links, to paste elsewhere' },
  { id: 'backup', label: 'Aielia backup (.json)', hint: 'Everything, to open in Aielia Write again' },
]

/** The one way to get an article out: a header button that opens the list of file formats. */
export function ExportMenu({ disabled, open: openItems = [], claimsUnknown = false, onReview, sources = 0, onExport }: {
  disabled: boolean
  /** What is still open in the article, in words; shown above the formats, with a way to go through it. */
  open?: string[]
  /** The article has text and no claims have been looked for yet, so nothing has been checked. */
  claimsUnknown?: boolean
  onReview?: () => void
  /** How many sources an export "with sources" would list; with none the choice is not offered. */
  sources?: number
  onExport: (format: ExportFormat, withSources: boolean) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [cite, setCite] = useState(false)
  const box = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent): void => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <div className="write__export" ref={box}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>Export</button>
      {open && (
        <ul className="write__menu write__menu--right" role="menu" aria-label="Export as">
          {(openItems.length > 0 || claimsUnknown) && (
            <li role="presentation" className="write__ready">
              <p>{[...openItems, ...(claimsUnknown ? ['claims not looked for yet'] : [])].join(', ')}</p>
              {openItems.length > 0 && onReview && <button type="button" role="menuitem" className="write__primary" onClick={() => { setOpen(false); onReview() }}>Review</button>}
              <p className="write__muted">Or export anyway:</p>
            </li>
          )}
          {sources > 0 && (
            <li role="presentation" className="write__cite">
              <label><input type="checkbox" role="menuitemcheckbox" aria-checked={cite} checked={cite} onChange={(e) => setCite(e.target.checked)} /> With sources ({sources}) as footnotes</label>
            </li>
          )}
          {CHOICES.map((c) => (
            <li key={c.id} role="presentation"><button type="button" role="menuitem" title={c.hint} onClick={() => { setOpen(false); onExport(c.id, cite && sources > 0 && c.id !== 'backup') }}>{c.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
