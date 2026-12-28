import { useEffect, useRef } from 'react'
import { useDraft, KEEP_DRAFT } from '../shared-ui/drafts'
import { ROUTINE_STEP_LABELS, type RoutineStep, type StepCard, type StepRefChoice } from '@buildaharness/aielia'

interface Props {
  /** Where what is typed is kept until it is saved or cancelled. */
  draftKey: string
  step: RoutineStep
  card: StepCard
  last: number
  /** Returns the save's promise: what was typed is kept until it is stored. */
  onSave: (set: Record<string, unknown>) => unknown
  onMove: (index: number) => void
  onClose: () => void
  /** Left without saving. */
  onCancel?: () => void
  /** A step just added: the keyboard goes to its first field. */
  /** Put the keyboard in the form: in its first field, or with 'missing' in the first one still empty (past the title, which may stay empty). */
  takeFocus?: boolean | 'missing'
}

const list = (text: string): string[] => text.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean)
const text = (value: unknown): string => (value === undefined ? '' : Array.isArray(value) ? value.join(', ') : String(value))

export function fieldToFill(form: Element, missing: boolean): HTMLElement | undefined {
  const fields = Array.from(form.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"]):not([type="radio"]), textarea, select'))
  return (missing ? fields.find((field, i) => i > 0 && !field.value) : undefined) ?? fields[0]
}

/** One step's parameters. Nothing is stored until Save; a field left empty that the step can do without is removed. */
export function StepEditor({ draftKey, step, card, last, onSave, onMove, onClose, onCancel, takeFocus }: Props): React.JSX.Element {
  const values = step as unknown as Record<string, unknown>
  // What was typed, with the step it was typed over: kept when the editor goes away without Save or Cancel.
  const kept = useDraft<{ typed: Record<string, unknown>; from: RoutineStep } | null>(draftKey, null)
  const draft = kept.value?.typed ?? {}
  const changed = !!kept.value && JSON.stringify(kept.value.from) !== JSON.stringify(step)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (takeFocus && form.current) fieldToFill(form.current, takeFocus === 'missing')?.focus() }, [takeFocus])
  const value = (key: string): unknown => (key in draft ? draft[key] : values[key])
  const put = (key: string, next: unknown): void => kept.set({ typed: { ...draft, [key]: next }, from: kept.value?.from ?? step })
  const cancel = (): void => { kept.clear(); onClose(); onCancel?.() }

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
    const saved = onSave(set)
    // kept until it is stored: a refused change leaves what was typed to try again
    if (saved && typeof (saved as PromiseLike<unknown>).then === 'function') void (saved as PromiseLike<unknown>).then((r) => { if (r !== KEEP_DRAFT) kept.clear() })
    else kept.clear()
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
    <form ref={form} className="write__form" aria-label={`Edit step ${card.number}`} noValidate onSubmit={save} onKeyDown={(e) => { if (e.key === 'Escape') cancel() }}>
      {input('title', `Title (empty: ${ROUTINE_STEP_LABELS[step.type]})`)}
      {fields()}
      {pick('onlyIf', 'Only if', card.choices.yesNo, 'Always run')}
      {changed && <p className="write__muted" role="status">This step changed after you started editing. Saving puts what you typed over it; Cancel shows the saved one.</p>}
      <button type="submit" className="plan-primary">Save step</button>
      <div className="routine-actions">
        <button type="button" className="write__link" disabled={card.number === 1} onClick={() => onMove(card.number - 2)}>Move up</button>
        <button type="button" className="write__link" disabled={card.number === last} onClick={() => onMove(card.number)}>Move down</button>
        <button type="button" className="write__link" onClick={cancel}>Cancel</button>
      </div>
    </form>
  )
}
