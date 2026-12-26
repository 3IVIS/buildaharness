import { useCallback, useEffect, useRef, useState } from 'react'
import { focusIsAdrift } from '../shared-ui/focus-keeper'
import type { Routine, RoutineRun } from '@buildaharness/aielia'
import type { WaitingStep } from '@buildaharness/runtime'
import { mailStepPreview } from '@buildaharness/runtime/mail'
import { plainReason } from './reasons'
import type { RoutinesServices } from './routines-services'
import { MAYBE_SENT, runWhen } from './RunsPanel'
import { beginSending, endSending, useSending, type WaitingNote } from './sending'
import { useDraft } from '../shared-ui/drafts'

export type { WaitingNote } from './sending'

interface Props {
  services: RoutinesServices
  waiting: { run: RoutineRun; routine: Routine }[]
  /** Kept above this panel, so that a run that stopped waiting by failing still says why. */
  notes: Record<string, WaitingNote>
  onNote: (runId: string, note: WaitingNote | undefined) => void
  /** Runs a change and reloads the screen. */
  act: (task: () => Promise<void>) => Promise<unknown>
}

// the runner's words when another press, tick or process holds the routine
const BUSY = 'it is running just now'

/** What waits for a yes, each as the exact email that would be sent. */
export function WaitingPanel({ services, waiting, notes, onNote, act }: Props): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  // the button just pressed is often gone afterwards: the keyboard goes to what was said, the next one, or the empty line
  const [settled, setSettled] = useState<{ runId: string }>()
  useEffect(() => {
    const box = root.current
    if (!settled || !box || (!focusIsAdrift() && !box.contains(document.activeElement))) return
    const own = box.querySelector(`[data-run="${CSS.escape(settled.runId)}"]`)
    const to = own ? own.querySelector<HTMLElement>('[role="alert"]') : box.querySelector<HTMLElement>('li, p')
    to?.focus()
  }, [settled])

  const gone = Object.entries(notes).filter(([id]) => !waiting.some((w) => w.run.id === id))
  return (
    <div ref={root}>
      {!waiting.length && !gone.length ? <p className="write__muted" tabIndex={-1}>Nothing is waiting for you.</p> : (
        <ul className="write__rows" aria-label="Waiting">
          {gone.map(([id, note]) => (
            <li key={id} data-run={id} className="routine-waiting" tabIndex={-1}>
              <strong>{note.name}</strong>
              <p role="alert" tabIndex={-1}>{note.text}</p>
              <button type="button" className="write__link" onClick={() => { onNote(id, undefined); setSettled({ runId: id }) }}>Dismiss</button>
            </li>
          ))}
          {waiting.map(({ run, routine }) => (
            <WaitingItem key={run.id} services={services} run={run} routine={routine} note={notes[run.id]} onNote={onNote} act={act} onDone={() => setSettled({ runId: run.id })} />
          ))}
        </ul>
      )}
    </div>
  )
}

const draftFields = (content: Record<string, unknown>): { subject: string; body: string } => {
  const draft = (content.draft ?? {}) as { subject?: unknown; body?: unknown }
  return { subject: typeof draft.subject === 'string' ? draft.subject : '', body: typeof draft.body === 'string' ? draft.body : '' }
}

/** A rewrite being typed, and the email it was started from. */
interface Rewrite {
  subject: string
  body: string
  from: { subject: string; body: string }
}

interface ItemProps extends Pick<Props, 'services' | 'onNote' | 'act'> {
  run: RoutineRun
  routine: Routine
  note?: WaitingNote
  /** Approve or Discard was carried out, or refused, and the screen was read again. */
  onDone: () => void
}

function WaitingItem({ services, run, routine, note, onNote, act, onDone }: ItemProps): React.JSX.Element {
  const name = routine.name || 'Untitled routine'
  const [loaded, setShown] = useState<WaitingStep | undefined>()
  // while its send is on the way the run shows what was said yes to, and takes no second press
  const inFlight = useSending().get(run.id)
  const sending = !!inFlight
  const shown = inFlight ?? loaded
  // An unsaved rewrite is kept: without it the card came back with the old text and Approve sent that. Gone on Save or Cancel.
  const stored = shown ? draftFields(shown.content) : undefined
  const rewrite = useDraft<Rewrite | null>(`routines:waiting:${run.id}`, null)
  const draft = rewrite.value ?? undefined
  const setDraft = (next: Rewrite | undefined): void => (next ? rewrite.set(next) : rewrite.clear())
  // the email changed under the rewrite (another tab, a run again): it is not put over the newer one unasked
  const changed = draft && stored && (draft.from.subject !== stored.subject || draft.from.body !== stored.body) ? stored : undefined
  // leaving the editor gives the keyboard back to the button that opened it
  const editButton = useRef<HTMLButtonElement>(null)
  const left = useRef(false)
  useEffect(() => {
    if (draft || !left.current || !editButton.current) return
    left.current = false
    editButton.current.focus()
  })
  const leave = (): void => { left.current = true; setDraft(undefined) }
  const load = useCallback(async () => setShown(await services.runner().waiting(run.id)), [services, run])
  useEffect(() => { if (!sending) load().catch(() => setShown(undefined)) }, [load, sending])

  /** A refusal or failure is said here, on the item, not behind this panel. */
  const attempt = (prefix: string, task: () => Promise<void>): Promise<unknown> => act(async () => {
    onNote(run.id, undefined)
    try {
      await task()
    } catch (e) {
      onNote(run.id, { name, text: `${prefix}: ${e instanceof Error ? e.message : String(e)}` })
    }
  })
  const approve = (w: WaitingStep): void => {
    if (!beginSending(run.id, w)) return
    void attempt('Not sent', async () => {
      const answer = await services.runner().approve(run.id, { stepId: w.stepId, fingerprint: w.fingerprint })
      // refused because someone else holds it: whether it gets sent is theirs to say, so nothing is claimed here
      if (!answer.ok && answer.reason === BUSY) return onNote(run.id, { name, text: 'It is being worked on just now. Look again in a moment.' })
      if (!answer.ok) throw new Error(answer.reason)
      if (answer.run.state !== 'failed') return
      const why = plainReason(routine, answer.run, answer.run.reason ?? 'it failed')
      // after a send that may have gone out, "Not sent" would be a claim nobody can make
      if (answer.run.maybeSent) onNote(run.id, { name, text: `${MAYBE_SENT} ${why}` })
      else throw new Error(why)
    }).finally(() => endSending(run.id)).then(onDone)
  }
  const save = (w: WaitingStep, next: Rewrite): void => void attempt('Not saved', async () => {
    const answer = await services.runner().editDraft(run.id, { stepId: w.stepId, fingerprint: w.fingerprint }, { subject: next.subject, body: next.body })
    if (!answer.ok) throw new Error(answer.reason)
    await load()
    leave()
  })
  const discard = (): void => void attempt('Not discarded', async () => {
    const answer = await services.runner().discard(run.id)
    if (!answer.ok) throw new Error(answer.reason)
  }).then(onDone)

  return (
    <li className="routine-waiting" data-run={run.id} tabIndex={-1}>
      <strong>{name}</strong> <span className="write__muted">{runWhen(run)}</span>
      {note && <p role="alert" tabIndex={-1}>{note.text}</p>}
      {!shown ? <p className="write__muted">Nothing can be shown for this run just now. If the app was closed while it was being sent, Runs says so within a few minutes; it is not sent twice.</p> : draft ? (
        <form className="write__form" onSubmit={(e) => { e.preventDefault(); save(shown, draft) }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); leave() } }}>
          <label>Subject<input autoFocus value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></label>
          <label>Message<textarea rows={8} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></label>
          {changed && <p className="write__muted" role="status">This email changed after you started editing. Saved now: “{changed.subject}: {changed.body}”. Saving puts yours in its place.</p>}
          <button type="submit" className="plan-primary">Save changes</button>
          <button type="button" className="write__link" onClick={leave}>Cancel</button>
        </form>
      ) : (
        <>
          <pre className="routine-text">{mailStepPreview(shown) ?? JSON.stringify(shown.content, null, 2)}</pre>
          {!services.canSend && <p className="write__muted">Email cannot be sent from here, so it stays waiting.</p>}
          <button type="button" className="plan-primary" disabled={!services.canSend || sending} onClick={(e) => { e.currentTarget.closest('li')?.focus(); approve(shown) }}>Approve</button>{' '}
          <button ref={editButton} type="button" className="write__link" disabled={sending} onClick={() => setDraft({ ...draftFields(shown.content), from: draftFields(shown.content) })}>Edit</button>{' '}
        </>
      )}
      {!draft && <button type="button" className="write__link" disabled={sending} onClick={discard}>Discard</button>}
      {sending && <p className="write__muted" role="status">Sending…</p>}
    </li>
  )
}
