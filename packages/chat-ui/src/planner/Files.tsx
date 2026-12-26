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

const CHOICES: ExportChoice<PlanFormat>[] = [
  ...TEXT_CHOICES.filter((c) => c.id !== 'markdown').map((c) => ({ ...c, hint: 'The plan as a document: tasks, notes and decisions' })),
  { id: 'outline', label: 'Markdown (.md)', hint: 'The task outline, which can be imported again' },
  { id: 'json', label: 'JSON (.json)', hint: 'Everything, which can be imported again' },
  { id: 'csv', label: 'CSV (.csv)', hint: 'One row per task, for a spreadsheet' },
  { id: 'ics', label: 'Calendar (.ics)', hint: 'Due dates and the deadline as all-day events' },
  { id: 'print', label: 'Print this view', hint: 'The outline, timeline or graph on screen' },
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
    accept: '.md,.markdown,.txt,.json', label: 'Plan file',
    limit: { bytes: MAX_IMPORT_BYTES, message: 'That file is too large to be a plan.', onError },
    onFile: (file) => {
      const format = /\.json$/i.test(file.name) ? 'json' : 'markdown'
      void file.text().then((text) => onImport(text, format, target.current), () => onError('That file could not be read.'))
    },
  })
  const importInto = (to: ImportTarget): void => { target.current = to; pick() }

  function exportPlan(of: Workplan, format: PlanFormat): void {
    const failed = (): void => onError('The file could not be saved.')
    const hand = (ext: string, data: string, type: string): void => { saveFile(`${documentFileName(of.title)}.${ext}`, data, type).catch(failed) }
    if (format === 'print') return window.print()
    if (format === 'outline') return hand('md', exportWorkplanMarkdown(of), 'text/markdown')
    if (format === 'json') return hand('json', exportWorkplanJson(of), 'application/json')
    if (format === 'csv') return hand('csv', exportWorkplanCsv(of, localDay()), 'text/csv')
    if (format === 'ics') {
      const dates = planCalendarDates(of, localDay())
      if (dates.length === 0) return onError('There is nothing to put in a calendar yet. Give the plan a project start and a deadline, or a task a due date.')
      return hand('ics', writeCalendar(dates, { product: 'Aielia Plan', at: new Date().toISOString() }), 'text/calendar')
    }
    exportText(format, planDocumentMarkdown(of, localDay()), { title: of.title }).catch(failed)
  }

  return (
    <div className="plan-files">
      <button type="button" className="write__link" onClick={() => importInto('new')}>Import as a new plan</button>
      {plan && <button type="button" className="write__link" onClick={() => importInto('open')}>Import into this plan</button>}
      {plan && <ExportMenu choices={CHOICES} onExport={(format) => exportPlan(plan, format)} />}
      {input}
    </div>
  )
}

/** Where the plans are kept, what leaves the device, and removing all of it. */
export function YourData({ busy, onDeleteAll }: { busy: boolean; onDeleteAll: () => void }): React.JSX.Element {
  return (
    <section aria-label="Your data">
      <h3>Your data</h3>
      <p className="write__muted">Your plans, decisions, chat and spending record are kept on this device. When you ask Aielia for something, your message and the parts of the plan it needs go to the model provider you chose. If web access is on, search words and page addresses go to the web search service. Editing by hand sends nothing. <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a></p>
      <DeleteAll label="Delete all Plan data" question="Delete everything Plan keeps on this device? Every plan with its versions and history, the chat, your settings (including an AI key saved for Plan) and the spending record are removed. This cannot be undone. Export a plan first if you want to keep it." busy={busy} onDeleteAll={onDeleteAll} />
    </section>
  )
}
