import { useCallback, useEffect, useState } from 'react'
import type { Routine, RoutineRun } from '@buildaharness/aielia'
import type { WaitingStep } from '@buildaharness/runtime'
import { mailStepPreview } from '@buildaharness/runtime/mail'
import type { RoutinesServices } from './routines-services'
import { runWhen } from './RunsPanel'

interface Props {
  services: RoutinesServices
  waiting: { run: RoutineRun; routine: Routine }[]
  /** Runs a change and reloads the screen. */
  act: (task: () => Promise<void>) => void
}

/** What waits for a yes, each as the exact email that would be sent. */
export function WaitingPanel({ services, waiting, act }: Props): React.JSX.Element {
  if (!waiting.length) return <p className="write__muted">Nothing is waiting for you.</p>
  return (
    <ul className="write__rows" aria-label="Waiting">
      {waiting.map(({ run, routine }) => <WaitingItem key={run.id} services={services} run={run} name={routine.name || 'Untitled routine'} act={act} />)}
    </ul>
  )
}

const draftFields = (content: Record<string, unknown>): { subject: string; body: string } => {
  const draft = (content.draft ?? {}) as { subject?: unknown; body?: unknown }
  return { subject: typeof draft.subject === 'string' ? draft.subject : '', body: typeof draft.body === 'string' ? draft.body : '' }
}

function WaitingItem({ services, run, name, act }: { services: RoutinesServices; run: RoutineRun; name: string; act: Props['act'] }): React.JSX.Element {
  const [shown, setShown] = useState<WaitingStep | undefined>()
  const [draft, setDraft] = useState<{ subject: string; body: string } | undefined>()
  const load = useCallback(async () => setShown(await services.runner().waiting(run.id)), [services, run.id])
  useEffect(() => { load().catch(() => setShown(undefined)) }, [load])

  const approve = (w: WaitingStep): void => act(async () => {
    const answer = await services.runner().approve(run.id, { stepId: w.stepId, fingerprint: w.fingerprint })
    if (!answer.ok) throw new Error(answer.reason)
    if (answer.run.state === 'failed') throw new Error(answer.run.reason ?? 'it failed')
  })
  const save = (w: WaitingStep, next: { subject: string; body: string }): void => act(async () => {
    const answer = await services.runner().editDraft(run.id, { stepId: w.stepId, fingerprint: w.fingerprint }, next)
    if (!answer.ok) throw new Error(answer.reason)
    setDraft(undefined)
    await load()
  })
  const discard = (): void => act(async () => {
    const answer = await services.runner().discard(run.id)
    if (!answer.ok) throw new Error(answer.reason)
  })

  return (
    <li>
      <strong>{name}</strong> <span className="write__muted">{runWhen(run)}</span>
      {!shown ? <p className="write__muted">Nothing can be shown for this run.</p> : draft ? (
        <form className="write__form" onSubmit={(e) => { e.preventDefault(); save(shown, draft) }}>
          <label>Subject<input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></label>
          <label>Message<textarea rows={8} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></label>
          <button type="submit" className="plan-primary">Save changes</button>
          <button type="button" className="write__link" onClick={() => setDraft(undefined)}>Cancel</button>
        </form>
      ) : (
        <>
          <pre className="routine-text">{mailStepPreview(shown) ?? JSON.stringify(shown.content, null, 2)}</pre>
          {!services.canSend && <p className="write__muted">Email cannot be sent from here, so it stays waiting.</p>}
          <button type="button" className="plan-primary" disabled={!services.canSend} onClick={() => approve(shown)}>Approve</button>{' '}
          <button type="button" className="write__link" onClick={() => setDraft(draftFields(shown.content))}>Edit</button>{' '}
        </>
      )}
      {!draft && <button type="button" className="write__link" onClick={discard}>Discard</button>}
    </li>
  )
}
