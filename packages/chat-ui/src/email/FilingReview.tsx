import { useEffect, useMemo, useRef, useState } from 'react'
import {
  initialChoices, isNew, movePlan, newDest, plannedCount, reviewGroups, setMany, setThread, type Choices, type FilingView,
} from '@buildaharness/aielia'

/**
 * The folder suggestions for informative mail, where the owner decides: tick or untick each email or a whole folder's worth, change the folder of
 * one, then review what would move. In this version moving is switched off: the review says what would move and nothing in Mail changes. The
 * state is pure (`filing-review.ts` in the library); this only draws it. Text from mail (subjects, senders, reasons) is only ever rendered as text.
 */
export function FilingReview({ view, onOpen }: { view: FilingView; onOpen?: (threadId: string) => void }): React.JSX.Element {
  const [choices, setChoices] = useState<Choices>(() => initialChoices(view))
  const [reviewing, setReviewing] = useState(false)
  // Folded groups, by destination. With many groups they start folded (as the sender list does), with a few they start open; the owner's own folding wins.
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const groups = useMemo(() => reviewGroups(view, choices), [view, choices])
  const plan = useMemo(() => movePlan(view, choices), [view, choices])
  const newNames = useMemo(() => view.groups.filter((g) => g.isNew).map((g) => g.folder), [view])
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  const picked = plannedCount(plan)
  const all = groups.flatMap((g) => g.rows.map((r) => r.threadId))

  return (
    <div className="fr">
      <p className="wb__lead">
        {view.informative - view.undecided} of {view.informative} informative threads have a suggested folder (last {view.windowDays} days). {view.needAction} need you and are left alone.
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
          <p className="wb__lead">{picked} {picked === 1 ? 'email' : 'emails'} would move:</p>
          <ul className="wb__list">
            {plan.moves.map((m) => <li key={m.folderId}>{m.threadIds.length} → {m.folder}</li>)}
          </ul>
          {plan.needsFolder.map((n) => <p key={n.name} className="wb__muted">{n.threadIds.length} want a new folder “{n.name}”, which does not exist yet, so they are not included.</p>)}
          <p className="wb__muted">{plan.staying} stay in the inbox.</p>
          <p className="wb__note" role="status">Moving mail is switched off in this test version, so nothing has been changed in Mail.</p>
          <div className="fr__foot"><button type="button" className="wb__link" onClick={() => setReviewing(false)}>Back to the list</button></div>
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
