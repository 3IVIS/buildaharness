import { t } from '../messages/helpers'
import { DOCUMENT_FORMATS, exportDocument, type DocumentFormat, type DocumentMeta } from '@buildaharness/runtime'
import { saveFile } from '../save-file'
import { printDocument } from './print-document'

/** The formats every app offers for its text. An app adds its own data formats (backup, CSV, calendar) beside them. */
export type TextFormat = DocumentFormat | 'pdf'

export const TEXT_CHOICES: readonly { id: TextFormat; label: string }[] = [
  { id: 'pdf', get label() { return t('pdfThroughPrint') } },
  ...DOCUMENT_FORMATS.map((f) => ({ id: f.id as TextFormat, label: f.label })),
]

/** The same formats as items of a menu that also holds other actions. */
export const SAVE_AS_CHOICES: readonly { id: TextFormat; label: string }[] = TEXT_CHOICES.map((c) => ({ id: c.id, get label() { return t('saveAs', { format: c.id === 'html' ? t('webPage') : { pdf: 'PDF', markdown: 'Markdown', word: 'Word' }[c.id] }) } }))

/** Hands the person the text in the chosen format. `false` when they cancel the save dialog. */
export async function exportText(format: TextFormat, markdown: string, meta: DocumentMeta & { name?: string } = {}): Promise<boolean> {
  if (format === 'pdf') {
    await printDocument(markdown, meta)
    return true
  }
  const file = exportDocument(format, markdown, meta)
  return saveFile(file.name, file.data, file.mime)
}
