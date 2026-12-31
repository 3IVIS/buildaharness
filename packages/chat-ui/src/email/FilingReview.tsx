import './workbench.css'
import { useEffect, useMemo, useRef } from 'react'
import {
  filingUnreviewedNote, initialChoices, isNew, movePlan, newDest, plannedCount, reviewGroups, setMany, setThread, type Choices, type FilingMoveReport, type FilingUndoReport, type FilingView, type MovePlan,
} from '@buildaharness/aielia'
import { getKept, objectId, setKept, useKept } from './kept'

/**
 * The folder suggestions for informative mail, where the owner decides: tick or untick each email or a whole folder's worth, change the folder of
 * one, then review what would move. With a `mover`, confirming the review moves the mail and offers undo; without one the review is a preview. The
 * state is pure (`filing-review.ts` in the library); this only draws it. Text from mail (subjects, senders, reasons) is only ever rendered as text.
 */
export interface FilingMover { move(plan: MovePlan): Promise<FilingMoveReport>; undo(actionIds: readonly string[]): Promise<FilingUndoReport> }

export function FilingReview({ view, onOpen, mover }: { view: FilingView; onOpen?: (threadId: string) => void; mover?: FilingMover }): React.JSX.Element {
  // What was ticked, and what a move did, are kept with the suggestions themselves: this list is drawn again when the chat or mailbox is.
  const at = `filing:${objectId(view)}`
  const [report, setReport] = useKept<FilingMoveReport | undefined>(at, 'report', () => undefined)
  const [undone, setUndone] = useKept<FilingUndoReport | undefined>(at, 'undone', () => undefined)
  const [working, setWorking] = useKept<boolean>(at, 'working', () => false)
  const [failed, setFailed] = useKept<string | undefined>(at, 'failed', () => undefined)
  const act = async (fn: () => Promise<void>): Promise<void> => {
    // Read where it is kept: it stops a second click before the first re-render, and one on a list drawn again. A move is never sent twice.
    if (getKept(at, 'working', () => false)) return
    setKept(at, 'working', true, () => false)
    setFailed(undefined)
    try { await fn() } catch (e) { setFailed(e instanceof Error ? e.message : String(e)) } finally { setWorking(false) }
  }
  const [choices, setChoices] = useKept<Choices>(at, 'choices', () => initialChoices(view))
  const [reviewing, setReviewing] = useKept<boolean>(at, 'reviewing', () => false)
  // Folded groups, by destination. With many groups they start folded (as the sender list does), with a few they start open; the owner's own folding wins.
  const [folded, setFolded] = useKept<Record<string, boolean>>(at, 'folded', () => ({}))
  const groups = useMemo(() => reviewGroups(view, choices), [view, choices])
  const plan = useMemo(() => movePlan(view, choices), [view, choices])
  const newNames = useMemo(() => view.groups.filter((g) => g.isNew).map((g) => g.folder), [view])
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  const unreviewed = filingUnreviewedNote(view)
  const left = view.needAction === 0 ? '' : view.needAction === 1 ? '1 needs you and is left alone.' : `${view.needAction} need you and are left alone.`
  // Nothing to file: no list, so no "Select all" and no "Review 0 moves".
  if (view.informative === 0) return <p role="status" className="wb__note">{view.failedCalls > 0 ? 'Some mail could not be reviewed (the AI gave no usable answer), so there may be more to file. Run it again. ' : ''}No informative mail to file in the last {view.windowDays} days. {left} {unreviewed}</p>
  const picked = plannedCount(plan)
  const all = groups.flatMap((g) => g.rows.map((r) => r.threadId))

  // What a move did is said even after moving was switched off: the mail it moved stays moved.
  if (report) {
    return (
      <div className="fr">
        <p className="wb__lead">{report.total === 0 ? 'Nothing was moved.' : `Moved ${report.total} ${report.total === 1 ? 'message' : 'messages'}:`}</p>
        {report.moved.length > 0 && <ul className="wb__list">{report.moved.map((m) => <li key={m.folder}>{m.messages} → {m.folder}</li>)}</ul>}
        {report.error && <p className="wb__note" role="alert">{report.total === 0 ? report.error : `The rest were not moved. ${report.error.replace(' Nothing was sent to the mail server.', '')}`}</p>}
        {undone && <p className="wb__note" role="status">{undone.restored} put back in the inbox.{undone.left > 0 ? ` ${undone.left} left as they are: changed or removed since.` : ''}{undone.error ? ` ${undone.error}` : ''}</p>}
        {failed && <p className="wb__note" role="alert">{failed}</p>}
        {report.actionIds.length > 0 && !mover && !undone && <p className="wb__muted">Moving mail is switched off for this mailbox. Switch it on to undo this here.</p>}
        {mover && report.actionIds.length > 0 && (!undone || undone.error) && (
          <div className="fr__foot">
            <span className="wb__muted">Undo is available until the app closes.</span>
            <button type="button" className="wb__link" disabled={working} onClick={() => void act(async () => setUndone(await mover.undo(report.actionIds)))}>{working ? 'Undoing…' : 'Undo'}</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fr">
      {unreviewed && <p role="status" className="wb__note">{unreviewed}</p>}
      <p className="wb__lead">
        {view.informative - view.undecided} of {view.informative} informative threads have a suggested folder (last {view.windowDays} days). {left}
      </p>
      {!reviewing && (
        <>
          <div className="fr__tools">
            <button type="button" className="wb__link" onClick={() => setChoices((c) => setMany(c, all.filter((id) => !isNew(c[id]?.dest ?? '') && (c[id]?.dest ?? '') !== ''), true))}>Select all</button>
            <button type="button" className="wb__link" onClick={() => setChoices((c) => setMany(c, all, false))}>Select none</button>
          </div>
          {groups.map((g) => {
            const movable = g.dest !== '' && !isNew(g.dest)
            const isFolded = folded[g.dest || 'none'] ?? groups.length > 4
            return (
              <section key={g.dest || 'none'} className="fr__group">
                <GroupHeader folded={isFolded} onFold={() => setFolded((f) => ({ ...f, [g.dest || 'none']: !isFolded }))} label={g.dest === '' ? 'No folder suggested' : isNew(g.dest) ? `New folder “${g.label}”` : g.label} ticked={g.ticked} total={g.rows.length} movable={movable}
                  onToggle={(on) => setChoices((c) => setMany(c, g.rows.map((r) => r.threadId), on))} />
                {!isFolded && isNew(g.dest) && <p className="wb__muted fr__hint">This folder does not exist yet. Create it in Mail, or pick an existing folder for each email.</p>}
                {!isFolded && <ul className="fr__rows">
                  {g.rows.map((r) => {
                    const c = choices[r.threadId]
                    return (
                      <li key={r.threadId} className={c?.on ? 'is-on' : 'is-off'}>
                        <input type="checkbox" aria-label={`Move ${r.subject}`} checked={!!c?.on} disabled={!movable} onChange={(e) => setChoices((cs) => setThread(cs, r.threadId, { on: e.target.checked }))} />
                        <span className="fr__text" title={r.reason}>
                          {onOpen ? <button type="button" className="wb__link" onClick={() => onOpen(r.threadId)}>{r.subject}</button> : r.subject}
                          <span className="wb__muted"> {r.sender} · {r.reason}</span>
                        </span>
                        <select aria-label={`Folder for ${r.subject}`} value={c?.dest ?? ''} onChange={(e) => setChoices((cs) => setThread(cs, r.threadId, { dest: e.target.value }))}>
                          <option value="">Stay in the inbox</option>
                          {view.destinations.map((f) => <option key={f.id} value={`f:${f.id}`}>{f.name}</option>)}
                          {newNames.map((n) => <option key={n} value={newDest(n)}>New: {n}</option>)}
                        </select>
                      </li>
                    )
                  })}
                </ul>}
              </section>
            )
          })}
          <div className="fr__foot">
            <span>{picked} selected{plan.staying > 0 ? `, ${plan.staying} stay in the inbox` : ''}</span>
            <button type="button" className="fr__primary" disabled={picked === 0} onClick={() => setReviewing(true)}>Review {picked} {picked === 1 ? 'move' : 'moves'}</button>
          </div>
        </>
      )}
      {reviewing && (
        <div className="fr__plan" role="region" aria-label="Moves to review">
          <p className="wb__lead">{picked} {picked === 1 ? 'email' : 'emails'} {mover ? 'will move' : 'would move'}:</p>
          <ul className="wb__list">
            {plan.moves.map((m) => <li key={m.folderId}>{m.threadIds.length} → {m.folder}</li>)}
          </ul>
          {plan.needsFolder.map((n) => <p key={n.name} className="wb__muted">{n.threadIds.length} want a new folder “{n.name}”, which does not exist yet, so they are not included.</p>)}
          <p className="wb__muted">{plan.staying} stay in the inbox.</p>
          {!mover && !working && !failed && <p className="wb__note" role="status">Moving mail is switched off for this mailbox, so nothing has been changed.</p>}
          {!mover && working && <p className="wb__note" role="status">Moving mail was switched off while this was moving. What was moved is listed here in a moment.</p>}
          {failed && <p className="wb__note" role="alert">{failed}</p>}
          <div className="fr__foot">
            <button type="button" className="wb__link" disabled={working} onClick={() => setReviewing(false)}>Back to the list</button>
            {mover && <button type="button" className="fr__primary" disabled={working || picked === 0} onClick={() => void act(async () => setReport(await mover.move(plan)))}>{working ? 'Moving…' : `Move ${picked} ${picked === 1 ? 'email' : 'emails'}`}</button>}
          </div>
        </div>
      )}
    </div>
  )
}

function GroupHeader({ label, ticked, total, movable, folded, onFold, onToggle }: { label: string; ticked: number; total: number; movable: boolean; folded: boolean; onFold: () => void; onToggle: (on: boolean) => void }): React.JSX.Element {
  const box = useRef<HTMLInputElement | null>(null)
  useEffect(() => { if (box.current) box.current.indeterminate = ticked > 0 && ticked < total }, [ticked, total])
  return (
    <div className="fr__head">
      <button type="button" className="fr__fold" aria-expanded={!folded} aria-label={`${folded ? 'Show' : 'Hide'} ${label}`} title={folded ? 'Show' : 'Hide'} onClick={onFold}>{folded ? '▸' : '▾'}</button>
      <input ref={box} type="checkbox" aria-label={`All of ${label}`} checked={ticked === total && total > 0} disabled={!movable} onChange={(e) => onToggle(e.target.checked)} />
      <button type="button" className="fr__name" onClick={onFold}><strong>{label}</strong> <span className="wb__muted">{ticked} of {total}</span></button>
    </div>
  )
}
