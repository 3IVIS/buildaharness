import { t } from '../messages/plan'
import { useRef } from 'react'
import { exportWorkplanCsv, exportWorkplanJson, exportWorkplanMarkdown, planCalendarDates, planDocumentMarkdown, PRIVACY_URL, type Workplan } from '@buildaharness/aielia'
import { documentFileName, writeCalendar } from '@buildaharness/runtime'
import { saveFile } from '../save-file'
import { ExportMenu, type ExportChoice } from '../shared-ui/ExportMenu'
import { exportText, TEXT_CHOICES, type TextFormat } from '../shared-ui/export-document'
import { useFilePicker } from '../shared-ui/useFilePicker'
import { localDay } from '../shared-ui/dates'
import { DeleteAll } from '../shared-ui/DeleteAll'

/** A plan file is text written by a person or a tool; anything this large is not one. */
const MAX_IMPORT_BYTES = 2_000_000

type PlanFormat = TextFormat | 'outline' | 'json' | 'csv' | 'ics' | 'print'

const choices = (): ExportChoice<PlanFormat>[] => [
  ...TEXT_CHOICES.filter((c) => c.id !== 'markdown').map((c) => ({ ...c, hint: t('asDocument') })),
  { id: 'outline', label: t('formatMarkdown'), hint: t('asOutline') },
  { id: 'json', label: t('formatJson'), hint: t('asEverything') },
  { id: 'csv', label: t('formatCsv'), hint: t('asSpreadsheet') },
  { id: 'ics', label: t('formatCalendar'), hint: t('asCalendar') },
  { id: 'print', label: t('printView'), hint: t('asPrint') },
]

export type ImportTarget = 'new' | 'open'

interface FilesProps {
  plan?: Workplan
  onImport: (text: string, format: 'markdown' | 'json', target: ImportTarget) => void
  onError: (message: string) => void
}

/** Import and export, under the list of plans. */
export function PlanFiles({ plan, onImport, onError }: FilesProps): React.JSX.Element {
  const target = useRef<ImportTarget>('new')
  const { pick, input } = useFilePicker({
    accept: '.md,.markdown,.txt,.json', label: t('planFile'),
    limit: { bytes: MAX_IMPORT_BYTES, message: t('tooLarge'), onError },
    onFile: (file) => {
      const format = /\.json$/i.test(file.name) ? 'json' : 'markdown'
      void file.text().then((text) => onImport(text, format, target.current), () => onError(t('notRead')))
    },
  })
  const importInto = (to: ImportTarget): void => { target.current = to; pick() }

  function exportPlan(of: Workplan, format: PlanFormat): void {
    const failed = (): void => onError(t('notSaved'))
    const hand = (ext: string, data: string, type: string): void => { saveFile(`${documentFileName(of.title)}.${ext}`, data, type).catch(failed) }
    if (format === 'print') return window.print()
    if (format === 'outline') return hand('md', exportWorkplanMarkdown(of), 'text/markdown')
    if (format === 'json') return hand('json', exportWorkplanJson(of), 'application/json')
    if (format === 'csv') return hand('csv', exportWorkplanCsv(of, localDay()), 'text/csv')
    if (format === 'ics') {
      const dates = planCalendarDates(of, localDay())
      if (dates.length === 0) return onError(t('noCalendar'))
      return hand('ics', writeCalendar(dates, { product: 'Aielia Plan', at: new Date().toISOString() }), 'text/calendar')
    }
    exportText(format, planDocumentMarkdown(of, localDay()), { title: of.title }).catch(failed)
  }

  return (
    <div className="plan-files">
      <button type="button" className="write__link" onClick={() => importInto('new')}>{t('importAsANewPlan')}</button>
      {plan && <button type="button" className="write__link" onClick={() => importInto('open')}>{t('importIntoThisPlan')}</button>}
      {plan && <ExportMenu choices={choices()} onExport={(format) => exportPlan(plan, format)} />}
      {input}
    </div>
  )
}

/** Where the plans are kept, what leaves the device, and removing all of it. */
export function YourData({ busy, onDeleteAll }: { busy: boolean; onDeleteAll: () => void }): React.JSX.Element {
  return (
    <section aria-label={t('yourData')}>
      <h3>{t('yourData')}</h3>
      <p className="write__muted">{t('yourPlansDecisionsChatAnd')}{' '}<a href={PRIVACY_URL} target="_blank" rel="noreferrer">{t('privacyPolicy')}</a></p>
      <DeleteAll label={t('deleteAllPlanData')} question={t('deleteEverythingPlanKeepsOn')} busy={busy} onDeleteAll={onDeleteAll} />
    </section>
  )
}
