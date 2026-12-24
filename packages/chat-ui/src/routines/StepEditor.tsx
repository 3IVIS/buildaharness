import { useEffect, useRef, useState } from 'react'
import { ROUTINE_STEP_LABELS, type RoutineStep, type StepCard, type StepRefChoice } from '@buildaharness/aielia'

interface Props {
  step: RoutineStep
  card: StepCard
  last: number
  onSave: (set: Record<string, unknown>) => void
  onMove: (index: number) => void
  onClose: () => void
  /** A step just added: the keyboard goes to its first field. */
  takeFocus?: boolean
}

const list = (text: string): string[] => text.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean)
const text = (value: unknown): string => (value === undefined ? '' : Array.isArray(value) ? value.join(', ') : String(value))

/** One step's parameters. Nothing is stored until Save; a field left empty that the step can do without is removed. */
export function StepEditor({ step, card, last, onSave, onMove, onClose, takeFocus }: Props): React.JSX.Element {
  const values = step as unknown as Record<string, unknown>
  const [draft, setDraft] = useState<Record<string, unknown>>({})
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (takeFocus) form.current?.querySelector<HTMLElement>('input, textarea, select')?.focus() }, [takeFocus])
  const value = (key: string): unknown => (key in draft ? draft[key] : values[key])
  const put = (key: string, next: unknown): void => setDraft((d) => ({ ...d, [key]: next }))

  function save(event: React.FormEvent): void {
    event.preventDefault()
    const set: Record<string, unknown> = {}
    for (const [key, raw] of Object.entries(draft)) {
      if (key === 'to') set[key] = list(text(raw))
      else if (key === 'fields') set[key] = list(text(raw)).length ? list(text(raw)) : null
      else if (key === 'maxResults' || key === 'sinceHours') set[key] = raw === '' ? null : Number(raw)
      else if (raw === '' && (key === 'onlyIf' || key === 'folder' || key === 'from' || key === 'about')) set[key] = null
      else set[key] = raw
    }
    onSave(set)
  }

  const input = (key: string, label: string, type = 'text'): React.JSX.Element => (
    <label>{label}<input type={type} value={text(value(key))} onChange={(e) => put(key, e.target.value)} /></label>
  )
  const area = (key: string, label: string): React.JSX.Element => (
    <label>{label}<textarea rows={3} value={text(value(key))} onChange={(e) => put(key, e.target.value)} /></label>
  )
  /** A reference to an earlier step. A value that no longer fits stays visible until another is chosen. */
  const pick = (key: string, label: string, choices: StepRefChoice[], none: string): React.JSX.Element => {
    const current = text(value(key))
    return (
      <label>{label}
        <select value={current} onChange={(e) => put(key, e.target.value)}>
          <option value="">{none}</option>
          {current && !choices.some((c) => c.id === current) && <option value={current}>A step that cannot be used here</option>}
          {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
    )
  }
  const inputs = (): React.JSX.Element => {
    const chosen = value('inputs') as string[]
    return (
      <fieldset>
        <legend>Uses the output of</legend>
        {card.choices.output.length === 0 && <span className="write__muted">No earlier step has an output.</span>}
        {card.choices.output.map((c) => (
          <label key={c.id} className="routine-check">
            <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => put('inputs', e.target.checked ? [...chosen, c.id] : chosen.filter((i) => i !== c.id))} />
            {c.label}
          </label>
        ))}
      </fieldset>
    )
  }

  function fields(): React.ReactNode {
    switch (step.type) {
      case 'fetch_page': return input('url', 'Page address', 'url')
      case 'changed_since_last': return <>{pick('input', 'Compares the output of', card.choices.text, 'Choose a step')}{input('about', 'Watch only the part about (optional; a model reads it when the text differs)')}</>
      case 'web_search': return <>{input('query', 'Search for')}{input('maxResults', 'Results, at most (1 to 20)', 'number')}</>
      case 'read_mail': return <>{input('folder', 'Folder')}{input('from', 'Only from')}{input('sinceHours', 'Only the last hours', 'number')}</>
      case 'ask_model': return (
        <>
          <label>Task
            <select value={text(value('task'))} onChange={(e) => put('task', e.target.value)}>
              <option value="summarise">Summarise</option>
              <option value="extract">Extract</option>
              <option value="judge">Answer yes or no</option>
            </select>
          </label>
          {area('instructions', 'Instructions')}
          {value('task') === 'extract' && input('fields', 'What to extract, separated by commas')}
          {inputs()}
        </>
      )
      case 'write_email': return <>{area('instructions', 'What the email should say')}{inputs()}</>
      case 'send_email': return <>{pick('draft', 'Draft to send', card.choices.draft, 'Choose a draft')}{input('to', 'To (addresses separated by commas)')}</>
      case 'notify': return <>{area('message', 'Message')}{inputs()}</>
      case 'save_note': return <>{input('noteTitle', 'Note title')}{inputs()}</>
    }
  }

  return (
    <form ref={form} className="write__form" aria-label={`Edit step ${card.number}`} noValidate onSubmit={save} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      {input('title', `Title (empty: ${ROUTINE_STEP_LABELS[step.type]})`)}
      {fields()}
      {pick('onlyIf', 'Only if', card.choices.yesNo, 'Always run')}
      <button type="submit" className="plan-primary">Save step</button>
      <div className="routine-actions">
        <button type="button" className="write__link" disabled={card.number === 1} onClick={() => onMove(card.number - 2)}>Move up</button>
        <button type="button" className="write__link" disabled={card.number === last} onClick={() => onMove(card.number)}>Move down</button>
        <button type="button" className="write__link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  )
}
