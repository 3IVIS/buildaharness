import { t } from '../messages/write'
import { useState } from 'react'
import { ExportMenu as Menu, type ExportChoice } from '../shared-ui/ExportMenu'
import { TEXT_CHOICES, type TextFormat } from '../shared-ui/export-document'

/** `copy` puts the formatted article on the clipboard instead of making a file. */
export type ExportFormat = TextFormat | 'copy' | 'backup'

const choices = (): ExportChoice<ExportFormat>[] => [
  ...TEXT_CHOICES.map((f) => ({ ...f, hint: t('articleTextOnly') })),
  { id: 'copy', label: t('copyFormattedLabel'), hint: t('copyFormattedHint') },
  { id: 'backup', label: t('backupLabel'), hint: t('backupHint') },
]

/** Write's export button: the shared menu, with what is still open in the article and the choice of footnoted sources above the formats. */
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
  const [cite, setCite] = useState(false)
  return (
    <Menu className="write__export" disabled={disabled} choices={choices()} onExport={(id) => onExport(id, cite && sources > 0 && id !== 'backup')}
      header={(close) => (
        <>
          {(openItems.length > 0 || claimsUnknown) && (
            <li role="presentation" className="write__ready">
              <p>{[...openItems, ...(claimsUnknown ? [t('claimsNotLooked')] : [])].join(', ')}</p>
              {openItems.length > 0 && onReview && <button type="button" role="menuitem" className="write__primary" onClick={() => { close(); onReview() }}>{t('review')}</button>}
              <p className="write__muted">{t('orExportAnyway')}</p>
            </li>
          )}
          {sources > 0 && (
            <li role="presentation" className="write__cite">
              <label><input type="checkbox" role="menuitemcheckbox" aria-checked={cite} checked={cite} onChange={(e) => setCite(e.target.checked)} />{' '}{t('withSourcesAsFootnotes', { sources })}</label>
            </li>
          )}
        </>
      )} />
  )
}
