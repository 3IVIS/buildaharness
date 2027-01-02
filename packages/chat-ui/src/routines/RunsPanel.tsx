import { dateLocale } from '../shared-ui/language'
import { t } from '../messages/routines'
import { diffForDisplay } from '@buildaharness/runtime'
import { runHeadline, stepChanges, stepOutputText, usdText, type Routine, type RoutineRun, type RoutineStep } from '@buildaharness/aielia'
import { stepName } from './reasons'

export const MAYBE_SENT = 'It may have been sent. Check before doing anything; it is not sent again by itself.'
export const runWhen = (run: RoutineRun): string => new Date(run.startedAt).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })
const money = (usd: number | undefined): string => (usd ? ` · ${usdText(usd)}` : '')

/** How long a step took, in seconds. */
const took = (ms: number): string => (ms < 50 ? '<0.1 s' : `${(ms / 1000).toFixed(1)} s`)

const badges = (): Record<RoutineRun['state'], [label: string, tone: string]> => ({
  queued: [t('badgeQueued'), ''], running: [t('badgeRunning'), ''], waiting_for_approval: [t('badgeWaiting'), 'warn'], done: [t('badgeDone'), 'ok'],
  stopped: [t('badgeStopped'), ''], failed: [t('badgeFailed'), 'danger'], skipped: [t('badgeSkipped'), ''], missed: [t('badgeMissed'), 'warn'],
})

/** A stored value as a person reads it: the words of a text, an email or a yes/no answer, never escaped JSON. */
function plain(value: unknown): string {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return String(value)
  const v = value as { subject?: unknown; body?: unknown; text?: unknown }
  if (typeof v.subject === 'string' && typeof v.body === 'string') return t('emailText', { subject: v.subject, body: v.body })
  return typeof v.text === 'string' ? v.text : stepOutputText(JSON.stringify(value))
}
/** A record kept only the start of a long value, which no longer parses: the escapes are undone by hand. */
const unescaped = (cut: string): string => cut.replace(/\\n/g, '\n').replace(/\\t/g, ' ').replace(/\\"/g, '"')
const parsed = (stored: string): unknown => { try { return JSON.parse(stored) as unknown } catch { return undefined } }

function outputWords(stored: string): string {
  const value = parsed(stored)
  if (value === undefined) return stored.startsWith('{') ? unescaped(stored) : stepOutputText(stored)
  return typeof value === 'object' && value && 'yes' in value ? stepOutputText(stored) : plain(value)
}

/** What a step was given, each part under the name of the step it came from. */
function givenWords(stored: string, step: RoutineStep | undefined, nameOf: (id: string) => string): string {
  const value = parsed(stored)
  if (!value || typeof value !== 'object') return unescaped(stored)
  const source = (key: string): string | undefined => {
    if (!step) return undefined
    if (key === 'draft' && step.type === 'send_email') return step.draft
    if (key === 'input' && step.type === 'changed_since_last') return step.input
    const at = /^input_(\d+)$/.exec(key)?.[1]
    return at !== undefined && 'inputs' in step ? step.inputs[Number(at)] : undefined
  }
  const parts = Object.entries(value).map(([key, v]) => ({ from: source(key), words: plain(v) }))
  return parts.map((p) => (parts.length > 1 && p.from ? `${nameOf(p.from)}:\n${p.words}` : p.words)).join('\n\n')
}

/** A step's state as words. A run that is over waits for nothing, whatever its record says of the step it stopped at. */
function stateWords(run: RoutineRun, state: RoutineRun['steps'][number]['state']): string {
  if (state === 'waiting_for_approval' && run.state !== 'waiting_for_approval') return run.maybeSent ? t('stateMaybeSent') : t('stateNotSent')
  const words: Record<string, string> = { pending: t('statePending'), running: t('stateRunning'), done: t('stateDone'), failed: t('stateFailed'), skipped: t('stateSkipped'), waiting_for_approval: t('stateWaitingForApproval') }
  return words[state] ?? state.replace(/_/g, ' ')
}

interface Props {
  routine: Routine
  runs: RoutineRun[]
  /** Sends the run to chat; absent where there is no chat. */
  onExplain?: (runId: string) => void
  /** Runs the routine as it is now, the way that run was started; absent where it cannot. */
  again?: { can: (run: RoutineRun) => boolean; run: (run: RoutineRun) => void }
  /** Goes to the approvals, from a run that waits for one. */
  onWaiting?: () => void
  /** A run just made: shown opened. */
  opened?: string
}

/** A routine's past runs, newest first; each opens to its steps. Run outputs can hold page text, so they are shown as text only. */
export function RunsPanel({ routine, runs, onExplain, again, opened, onWaiting }: Props): React.JSX.Element {
  if (!runs.length) return <p className="write__muted">{t('noRunsYetTestRuns')}</p>
  const stepOf = (stepId: string) => routine.steps.find((s) => s.id === stepId)
  const nameOf = (stepId: string): string => stepName(routine, stepId)
  const over = (run: RoutineRun): boolean => !['queued', 'running', 'waiting_for_approval'].includes(run.state)
  return (
    <ul className="write__rows routine-runs" aria-label={t('runs')}>
      {[...runs].sort((a, b) => b.startedAt - a.startedAt).map((run) => (
        <li key={run.id}>
          <details data-run={run.id} open={run.id === opened || undefined}>
            <summary><span className={`routine-badge ${badges()[run.state][1]}`}>{badges()[run.state][0]}</span> {runWhen(run)} · {runHeadline(routine, run)}{run.trigger === 'test' && run.state !== 'done' ? ' (test)' : ''}{money(run.costUsd)}</summary>
            <p className="routine-actions">
              {onWaiting && run.state === 'waiting_for_approval' && <button type="button" className="write__link" onClick={onWaiting}>{t('reviewAndApprove')}</button>}
              {again && over(run) && <button type="button" className="write__link" disabled={!again.can(run)} onClick={() => again.run(run)}>{t('runAgain')}</button>}
              {onExplain && <button type="button" className="write__link" onClick={() => onExplain(run.id)}>{t('explainThisRun')}</button>}
            </p>
            {run.maybeSent && <p role="alert">{t('maybeSent')}</p>}
            <ol>
              {run.steps.map((s) => {
                const changes = stepOf(s.stepId)?.type === 'changed_since_last' && s.output ? stepChanges(s.output) : undefined
                return (
                  <li key={s.stepId}>
                    <strong>{nameOf(s.stepId)}</strong> · {stateWords(run, s.state)}{s.ms === undefined ? '' : ` · ${took(s.ms)}`}{money(s.costUsd)}
                    {s.input && <details><summary>{t('given')}</summary><pre className="routine-text">{givenWords(s.input, stepOf(s.stepId), nameOf)}</pre></details>}
                    {changes ? <Changes lines={changes} /> : s.output && <pre className="routine-text">{outputWords(s.output)}</pre>}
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
    <ul className="routine-changes" aria-label={t('whatChanged')}>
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
