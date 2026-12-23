import { useState } from 'react'
import { ROUTINE_STEP_LABELS, type RoutineStep } from '@buildaharness/aielia'

/** What a pasted text stands in for: the key the runner reads it by. */
const keyOf = (step: RoutineStep): string => (step.type === 'fetch_page' ? step.url : step.type === 'web_search' ? step.query : 'mail')
const askFor = (step: RoutineStep): string =>
  step.type === 'fetch_page' ? `What the page says (${step.url})` : step.type === 'web_search' ? `What the search found (${step.query})` : 'The mail it would read'

/** A test for steps that cannot be done here: the person pastes what each would have read, and the rest runs on it. */
export function TryOut({ steps, busy, onRun }: { steps: RoutineStep[]; busy: boolean; onRun: (given: Record<string, string>) => void }): React.JSX.Element {
  const [given, setGiven] = useState<Record<string, string>>({})
  const ready = steps.every((s) => given[keyOf(s)]?.trim())
  return (
    <details className="routine-tryout">
      <summary>Try it here with your own text</summary>
      <form className="write__form" onSubmit={(e) => { e.preventDefault(); if (ready) onRun(given) }}>
        {steps.map((s) => (
          <label key={s.id}>{s.title || ROUTINE_STEP_LABELS[s.type]}: {askFor(s)}
            <textarea rows={4} value={given[keyOf(s)] ?? ''} onChange={(e) => setGiven({ ...given, [keyOf(s)]: e.target.value })} />
          </label>
        ))}
        <button type="submit" className="plan-primary" disabled={!ready || busy}>Try it (sends nothing)</button>
      </form>
    </details>
  )
}
