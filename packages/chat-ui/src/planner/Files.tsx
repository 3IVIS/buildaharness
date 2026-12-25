import { useRef } from 'react'
import { exportWorkplanCsv, exportWorkplanJson, exportWorkplanMarkdown, planCalendarDates, PRIVACY_URL, type Workplan } from '@buildaharness/aielia'
import { writeCalendar } from '@buildaharness/runtime'
import { saveFile } from '../save-file'
import { useDialogs } from '../shared-ui/dialogs'
import { localDay } from '../shared-ui/dates'

/** A plan file is text written by a person or a tool; anything this large is not one. */
const MAX_IMPORT_BYTES = 2_000_000

const FORMATS = [
  { label: 'Markdown', ext: 'md', type: 'text/markdown', write: (p: Workplan) => exportWorkplanMarkdown(p) },
  { label: 'JSON', ext: 'json', type: 'application/json', write: (p: Workplan) => exportWorkplanJson(p) },
  { label: 'CSV', ext: 'csv', type: 'text/csv', write: (p: Workplan) => exportWorkplanCsv(p, localDay()) },
]

const fileName = (plan: Workplan, ext: string): string => `${plan.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'plan'}.${ext}`

export type ImportTarget = 'new' | 'open'

interface FilesProps {
  plan?: Workplan
  onImport: (text: string, format: 'markdown' | 'json', target: ImportTarget) => void
  onError: (message: string) => void
}

/** The import and export menu under the list of plans. */
export function PlanFiles({ plan, onImport, onError }: FilesProps): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const target = useRef<ImportTarget>('new')

  const pick = (to: ImportTarget): void => {
    target.current = to
    input.current?.click()
  }
  function read(file: File): void {
    if (file.size > MAX_IMPORT_BYTES) return onError('That file is too large to be a plan.')
    const format = /\.json$/i.test(file.name) ? 'json' : 'markdown'
    void file.text().then((text) => onImport(text, format, target.current), () => onError('That file could not be read.'))
  }

  const hand = (name: string, data: string, type: string): void => {
    saveFile(name, data, type).catch(() => onError('The file could not be saved.'))
  }

  /** Milestones, due dates and the deadline as all-day events. */
  function calendar(of: Workplan): void {
    const dates = planCalendarDates(of, localDay())
    if (dates.length === 0) return onError('There is nothing to put in a calendar yet. Give the plan a project start and a deadline, or a task a due date.')
    hand(fileName(of, 'ics'), writeCalendar(dates, { product: 'Aielia Plan', at: new Date().toISOString() }), 'text/calendar')
  }

  return (
    <details className="plan-files">
      <summary className="write__link">Import and export</summary>
      <button type="button" className="write__link" onClick={() => pick('new')}>Import as a new plan</button>
      {plan && <button type="button" className="write__link" onClick={() => pick('open')}>Import into this plan</button>}
      {plan && FORMATS.map((f) => (
        <button key={f.ext} type="button" className="write__link" onClick={() => hand(fileName(plan, f.ext), f.write(plan), f.type)}>Export {f.label}</button>
      ))}
      {plan && <button type="button" className="write__link" onClick={() => calendar(plan)}>Export calendar (.ics)</button>}
      {plan && <button type="button" className="write__link" onClick={() => window.print()}>Print or save as PDF</button>}
      <input ref={input} type="file" accept=".md,.markdown,.txt,.json" hidden aria-label="Plan file" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) read(file) }} />
    </details>
  )
}

/** Where the plans are kept, what leaves the device, and removing all of it. */
export function YourData({ busy, onDeleteAll }: { busy: boolean; onDeleteAll: () => void }): React.JSX.Element {
  const dialogs = useDialogs()
  async function ask(): Promise<void> {
    if (await dialogs.confirm('Delete everything Plan keeps on this device? Every plan with its versions and history, the chat, your settings (including an AI key saved for Plan) and the spending record are removed. This cannot be undone. Export a plan first if you want to keep it.', { yes: 'Delete everything' })) onDeleteAll()
  }
  return (
    <section aria-label="Your data">
      <h3>Your data</h3>
      <p className="write__muted">Your plans, decisions, chat and spending record are kept on this device. When you ask Aielia for something, your message and the parts of the plan it needs go to the model provider you chose. If web access is on, search words and page addresses go to the web search service. Editing by hand sends nothing. <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a></p>
      <button type="button" className="write__dangerbtn" disabled={busy} onClick={() => void ask()}>Delete all Plan data</button>
    </section>
  )
}
