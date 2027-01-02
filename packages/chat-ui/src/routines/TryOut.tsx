import { t } from '../messages/routines'
import { Fragment } from 'react'
import { useDraft } from '../shared-ui/drafts'
import { ROUTINE_STEP_LABELS, type RoutineStep } from '@buildaharness/aielia'

/** What a pasted text stands in for: the key the runner reads it by. */
const keyOf = (step: RoutineStep): string => (step.type === 'fetch_page' ? step.url : step.type === 'web_search' ? step.query : 'mail')
const askFor = (step: RoutineStep): string =>
  step.type === 'fetch_page' ? t('pageSays', { url: step.url }) : step.type === 'web_search' ? t('searchFound', { query: step.query }) : t('mailRead')

const NONE: Record<string, string> = {}

/**
 * A test for steps that cannot be done here: the person pastes what each would have read, and the rest runs on it. A step whose text is
 * compared with last time also takes what it said then, so that the difference is shown.
 */
export function TryOut({ draftKey, steps, compared, busy, onRun }: { /** Where the pasted texts are kept. */ draftKey: string; steps: RoutineStep[]; /** Ids of steps whose text a later step compares. */ compared: ReadonlySet<string>; busy: boolean; onRun: (given: Record<string, string>, lastTime?: Record<string, string>) => void }): React.JSX.Element {
  const { value: given, set: setGiven } = useDraft<Record<string, string>>(`${draftKey}:given`, NONE)
  const { value: before, set: setBefore } = useDraft<Record<string, string>>(`${draftKey}:before`, NONE)
  const ready = steps.every((s) => given[keyOf(s)]?.trim())
  return (
    <details className="routine-tryout">
      <summary>{t('tryItHereWithYour')}</summary>
      <form className="write__form" onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        const lastTime = Object.fromEntries(Object.entries(before).filter(([, text]) => text.trim()))
        onRun(given, Object.keys(lastTime).length ? lastTime : undefined)
      }}>
        {steps.map((s) => (
          <Fragment key={s.id}>
            <label>{s.title || ROUTINE_STEP_LABELS[s.type]}: {askFor(s)}
              <textarea rows={4} value={given[keyOf(s)] ?? ''} onChange={(e) => setGiven({ ...given, [keyOf(s)]: e.target.value })} />
            </label>
            {compared.has(s.id) && (
              <label>{t('whatItSaidLastTime')}
                <textarea rows={3} value={before[keyOf(s)] ?? ''} onChange={(e) => setBefore({ ...before, [keyOf(s)]: e.target.value })} />
              </label>
            )}
          </Fragment>
        ))}
        <button type="submit" className="plan-primary" disabled={!ready || busy}>{t('tryItSendsNothing')}</button>
      </form>
    </details>
  )
}
