import { diffForDisplay } from '@buildaharness/runtime'
import { ROUTINE_STEP_LABELS, runHeadline, stepChanges, stepOutputText, usdText, type Routine, type RoutineRun } from '@buildaharness/aielia'

export const runWhen = (run: RoutineRun): string => new Date(run.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const money = (usd: number | undefined): string => (usd ? ` · ${usdText(usd)}` : '')

/** How long a step took, in seconds. */
const took = (ms: number): string => (ms < 50 ? '<0.1 s' : `${(ms / 1000).toFixed(1)} s`)

const BADGES: Record<RoutineRun['state'], [label: string, tone: string]> = {
  queued: ['Queued', ''], running: ['Running', ''], waiting_for_approval: ['Waiting', 'warn'], done: ['Done', 'ok'],
  stopped: ['Stopped', ''], failed: ['Failed', 'danger'], skipped: ['Skipped', ''], missed: ['Missed', 'warn'],
}

interface Props {
  routine: Routine
  runs: RoutineRun[]
  /** Sends the run to chat; absent where there is no chat. */
  onExplain?: (runId: string) => void
  /** Runs the routine as it is now, the way that run was started; absent where it cannot. */
  again?: { can: (run: RoutineRun) => boolean; run: (run: RoutineRun) => void }
  /** A run just made: shown opened. */
  opened?: string
}

/** A routine's past runs, newest first; each opens to its steps. Run outputs can hold page text, so they are shown as text only. */
export function RunsPanel({ routine, runs, onExplain, again, opened }: Props): React.JSX.Element {
  if (!runs.length) return <p className="write__muted">No runs yet. Test runs the steps without sending anything.</p>
  const stepOf = (stepId: string) => routine.steps.find((s) => s.id === stepId)
  const nameOf = (stepId: string): string => {
    const step = stepOf(stepId)
    return step ? step.title || ROUTINE_STEP_LABELS[step.type] : 'A removed step'
  }
  const over = (run: RoutineRun): boolean => !['queued', 'running', 'waiting_for_approval'].includes(run.state)
  return (
    <ul className="write__rows routine-runs" aria-label="Runs">
      {[...runs].sort((a, b) => b.startedAt - a.startedAt).map((run) => (
        <li key={run.id}>
          <details open={run.id === opened || undefined}>
            <summary><span className={`routine-badge ${BADGES[run.state][1]}`}>{BADGES[run.state][0]}</span> {runWhen(run)} · {runHeadline(routine, run)}{run.trigger === 'test' && run.state !== 'done' ? ' (test)' : ''}{money(run.costUsd)}</summary>
            <p className="routine-actions">
              {again && over(run) && <button type="button" className="write__link" disabled={!again.can(run)} onClick={() => again.run(run)}>Run again</button>}
              {onExplain && <button type="button" className="write__link" onClick={() => onExplain(run.id)}>Explain this run</button>}
            </p>
            {run.maybeSent && <p role="alert">It may have been sent. Check before doing anything; it is not sent again by itself.</p>}
            <ol>
              {run.steps.map((s) => {
                const changes = stepOf(s.stepId)?.type === 'changed_since_last' && s.output ? stepChanges(s.output) : undefined
                return (
                  <li key={s.stepId}>
                    <strong>{nameOf(s.stepId)}</strong> · {s.state.replace(/_/g, ' ')}{s.ms === undefined ? '' : ` · ${took(s.ms)}`}{money(s.costUsd)}
                    {s.input && <details><summary>Given</summary><pre className="routine-text">{s.input}</pre></details>}
                    {changes ? <Changes lines={changes} /> : s.output && <pre className="routine-text">{stepOutputText(s.output)}</pre>}
                  </li>
                )
              })}
            </ol>
          </details>
        </li>
      ))}
    </ul>
  )
}

/** What is different from last time: gone words struck through, new words marked. */
function Changes({ lines }: { lines: NonNullable<ReturnType<typeof stepChanges>> }): React.JSX.Element {
  return (
    <ul className="routine-changes" aria-label="What changed">
      {diffForDisplay(lines).map((line, i) => (
        <li key={i}>
          {line.type === 'change'
            ? line.parts.map((part, j) => (part.type === 'del' ? <del key={j}>{part.text}</del> : part.type === 'add' ? <ins key={j}>{part.text}</ins> : <span key={j}>{part.text}</span>))
            : line.type === 'del' ? <del>{line.text}</del> : <ins>{line.text}</ins>}
        </li>
      ))}
    </ul>
  )
}
