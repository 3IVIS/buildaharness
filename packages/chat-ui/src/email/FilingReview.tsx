import { t } from '../messages/email'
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
  if (view.informative === 0) return <p role="status" className="wb__note">{view.failedCalls > 0 ? t('someMailCouldNotBe') : ''}{t('noInformativeMailToFile', { windowDays: view.windowDays, left, unreviewed })}</p>
  const picked = plannedCount(plan)
  const all = groups.flatMap((g) => g.rows.map((r) => r.threadId))

  // What a move did is said even after moving was switched off: the mail it moved stays moved.
  if (report) {
    return (
      <div className="fr">
        <p className="wb__lead">{report.total === 0 ? t('nothingWasMoved') : `Moved ${report.total} ${report.total === 1 ? 'message' : 'messages'}:`}</p>
        {report.moved.length > 0 && <ul className="wb__list">{report.moved.map((m) => <li key={m.folder}>{m.messages} → {m.folder}</li>)}</ul>}
        {report.error && <p className="wb__note" role="alert">{report.total === 0 ? report.error : t('theRestWereNotMoved', { error: report.error.replace(' Nothing was sent to the mail server.', '') })}</p>}
        {undone && <p className="wb__note" role="status">{t('putBackInTheInbox', { restored: undone.restored })}{undone.left > 0 ? t('leftAsTheyAreChanged', { count: undone.left }) : ''}{undone.error ? ` ${undone.error}` : ''}</p>}
        {failed && <p className="wb__note" role="alert">{failed}</p>}
        {report.actionIds.length > 0 && !mover && !undone && <p className="wb__muted">{t('movingMailIsSwitchedOff')}</p>}
        {mover && report.actionIds.length > 0 && (!undone || undone.error) && (
          <div className="fr__foot">
            <span className="wb__muted">{t('undoIsAvailableUntilThe')}</span>
            <button type="button" className="wb__link" disabled={working} onClick={() => void act(async () => setUndone(await mover.undo(report.actionIds)))}>{working ? t('undoing') : t('undo')}</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fr">
      {unreviewed && <p role="status" className="wb__note">{unreviewed}</p>}
      <p className="wb__lead">
        {view.informative - view.undecided}{' '}{t('ofInformativeThreadsHaveA', { informative: view.informative, windowDays: view.windowDays, left })}
      </p>
      {!reviewing && (
        <>
          <div className="fr__tools">
            <button type="button" className="wb__link" onClick={() => setChoices((c) => setMany(c, all.filter((id) => !isNew(c[id]?.dest ?? '') && (c[id]?.dest ?? '') !== ''), true))}>{t('selectAll')}</button>
            <button type="button" className="wb__link" onClick={() => setChoices((c) => setMany(c, all, false))}>{t('selectNone')}</button>
          </div>
          {groups.map((g) => {
            const movable = g.dest !== '' && !isNew(g.dest)
            const isFolded = folded[g.dest || 'none'] ?? groups.length > 4
            return (
              <section key={g.dest || 'none'} className="fr__group">
                <GroupHeader folded={isFolded} onFold={() => setFolded((f) => ({ ...f, [g.dest || 'none']: !isFolded }))} label={g.dest === '' ? t('noFolderSuggested') : isNew(g.dest) ? t('newFolder', { label: g.label }) : g.label} ticked={g.ticked} total={g.rows.length} movable={movable}
                  onToggle={(on) => setChoices((c) => setMany(c, g.rows.map((r) => r.threadId), on))} />
                {!isFolded && isNew(g.dest) && <p className="wb__muted fr__hint">{t('thisFolderDoesNotExist')}</p>}
                {!isFolded && <ul className="fr__rows">
                  {g.rows.map((r) => {
                    const c = choices[r.threadId]
                    return (
                      <li key={r.threadId} className={c?.on ? 'is-on' : 'is-off'}>
                        <input type="checkbox" aria-label={t('move', { subject: r.subject })} checked={!!c?.on} disabled={!movable} onChange={(e) => setChoices((cs) => setThread(cs, r.threadId, { on: e.target.checked }))} />
                        <span className="fr__text" title={r.reason}>
                          {onOpen ? <button type="button" className="wb__link" onClick={() => onOpen(r.threadId)}>{r.subject}</button> : r.subject}
                          <span className="wb__muted"> {r.sender} · {r.reason}</span>
                        </span>
                        <select aria-label={t('folderFor', { subject: r.subject })} value={c?.dest ?? ''} onChange={(e) => setChoices((cs) => setThread(cs, r.threadId, { dest: e.target.value }))}>
                          <option value="">{t('stayInTheInbox')}</option>
                          {view.destinations.map((f) => <option key={f.id} value={`f:${f.id}`}>{f.name}</option>)}
                          {newNames.map((n) => <option key={n} value={newDest(n)}>{t('new', { n })}</option>)}
                        </select>
                      </li>
                    )
                  })}
                </ul>}
              </section>
            )
          })}
          <div className="fr__foot">
            <span>{t('selected', { picked })}{plan.staying > 0 ? t('stayInTheInbox2', { staying: plan.staying }) : ''}</span>
            <button type="button" className="fr__primary" disabled={picked === 0} onClick={() => setReviewing(true)}>{t('review', { picked })}{' '}{picked === 1 ? 'move' : 'moves'}</button>
          </div>
        </>
      )}
      {reviewing && (
        <div className="fr__plan" role="region" aria-label={t('movesToReview')}>
          <p className="wb__lead">{picked} {picked === 1 ? 'email' : 'emails'} {mover ? 'will move' : 'would move'}:</p>
          <ul className="wb__list">
            {plan.moves.map((m) => <li key={m.folderId}>{m.threadIds.length} → {m.folder}</li>)}
          </ul>
          {plan.needsFolder.map((n) => <p key={n.name} className="wb__muted">{t('wantANewFolderWhich', { length: n.threadIds.length, name: n.name })}</p>)}
          <p className="wb__muted">{t('stayInTheInbox3', { staying: plan.staying })}</p>
          {!mover && !working && !failed && <p className="wb__note" role="status">{t('movingMailIsSwitchedOff2')}</p>}
          {!mover && working && <p className="wb__note" role="status">{t('movingMailWasSwitchedOff')}</p>}
          {failed && <p className="wb__note" role="alert">{failed}</p>}
          <div className="fr__foot">
            <button type="button" className="wb__link" disabled={working} onClick={() => setReviewing(false)}>{t('backToTheList')}</button>
            {mover && <button type="button" className="fr__primary" disabled={working || picked === 0} onClick={() => void act(async () => setReport(await mover.move(plan)))}>{working ? t('moving') : `Move ${picked} ${picked === 1 ? 'email' : 'emails'}`}</button>}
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
      <button type="button" className="fr__fold" aria-expanded={!folded} aria-label={`${folded ? 'Show' : 'Hide'} ${label}`} title={folded ? t('show') : t('hide')} onClick={onFold}>{folded ? '▸' : '▾'}</button>
      <input ref={box} type="checkbox" aria-label={t('allOf', { label })} checked={ticked === total && total > 0} disabled={!movable} onChange={(e) => onToggle(e.target.checked)} />
      <button type="button" className="fr__name" onClick={onFold}><strong>{label}</strong> <span className="wb__muted">{t('of', { ticked, total })}</span></button>
    </div>
  )
}
