import { t } from '../messages/write'
import { useMemo } from 'react'
import { markdownBlocks } from '@buildaharness/runtime'

/** The article as it will read. Clicking a paragraph goes to it in the text to edit; a link opens in a new tab. */
export function PreviewView({ markdown, onEdit }: { markdown: string; onEdit: (start: number) => void }): React.JSX.Element {
  const blocks = useMemo(() => markdownBlocks(markdown), [markdown])
  if (blocks.length === 0) return <div className="write__preview"><p className="write__muted">{t('nothingToPreviewYet')}</p></div>
  return (
    <div className="write__preview">
      {blocks.map((b) => (
        // The HTML comes from the shared converter, which escapes all text and drops unsafe link schemes.
        <div key={b.start} className="write__previewblock" title={t('clickToEdit')} dangerouslySetInnerHTML={{ __html: b.html }} onClick={(e) => {
          const link = (e.target as Element).closest('a')
          if (link) { e.preventDefault(); if (link.href) window.open(link.href, '_blank', 'noopener,noreferrer'); return }
          if (window.getSelection()?.toString()) return
          onEdit(b.start)
        }} />
      ))}
    </div>
  )
}
