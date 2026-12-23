import { ROUTINE_STEP_LABELS, stepOutputText, usdText, type Routine, type RoutineRun } from '@buildaharness/aielia'

export const runState = (run: RoutineRun): string => `${run.state.replace(/_/g, ' ')}${run.trigger === 'test' ? ' (test)' : ''}`
export const runWhen = (run: RoutineRun): string => new Date(run.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const money = (usd: number | undefined): string => (usd ? ` · ${usdText(usd)}` : '')

/** A routine's past runs, newest first; each opens to its steps. Run outputs can hold page text, so they are shown as text only. */
export function RunsPanel({ routine, runs, onExplain }: { routine: Routine; runs: RoutineRun[]; /** Sends the run to chat; absent where there is no chat. */ onExplain?: (runId: string) => void }): React.JSX.Element {
  if (!runs.length) return <p className="write__muted">No runs yet. Test runs the steps without sending anything.</p>
  const nameOf = (stepId: string): string => {
    const step = routine.steps.find((s) => s.id === stepId)
    return step ? step.title || ROUTINE_STEP_LABELS[step.type] : 'A removed step'
  }
  return (
    <ul className="write__rows" aria-label="Runs">
      {[...runs].sort((a, b) => b.startedAt - a.startedAt).map((run) => (
        <li key={run.id}>
          <details>
            <summary>{runWhen(run)} · {runState(run)}{money(run.costUsd)}</summary>
            {onExplain && <p><button type="button" className="write__link" onClick={() => onExplain(run.id)}>Explain this run</button></p>}
            {run.reason && <p>{run.reason}</p>}
            {run.maybeSent && <p role="alert">It may have been sent. Check before doing anything; it is not sent again by itself.</p>}
            <ol>
              {run.steps.map((s) => (
                <li key={s.stepId}>
                  <strong>{nameOf(s.stepId)}</strong> · {s.state.replace(/_/g, ' ')}{s.ms === undefined ? '' : ` · ${Math.round(s.ms)} ms`}{money(s.costUsd)}
                  {s.input && <details><summary>Given</summary><pre className="routine-text">{s.input}</pre></details>}
                  {s.output && <pre className="routine-text">{stepOutputText(s.output)}</pre>}
                </li>
              ))}
            </ol>
          </details>
        </li>
      ))}
    </ul>
  )
}
