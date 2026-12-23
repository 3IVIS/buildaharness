import { useEffect, useRef, useState } from 'react'
import { DOCUMENT_FORMATS, type DocumentFormat } from '@buildaharness/runtime'

export type ExportFormat = DocumentFormat | 'backup'

const CHOICES: { id: ExportFormat; label: string; hint: string }[] = [
  ...DOCUMENT_FORMATS.map((f) => ({ id: f.id as ExportFormat, label: f.label, hint: 'The article text only' })),
  { id: 'backup', label: 'Aielia backup (.json)', hint: 'Everything, to open in Aielia Write again' },
]

/** The one way to get an article out: a header button that opens the list of file formats. */
export function ExportMenu({ disabled, onExport }: { disabled: boolean; onExport: (format: ExportFormat) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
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
          {CHOICES.map((c) => (
            <li key={c.id} role="presentation"><button type="button" role="menuitem" title={c.hint} onClick={() => { setOpen(false); onExport(c.id) }}>{c.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
