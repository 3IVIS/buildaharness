import { t } from '../messages/plan'
import { useRef, useState } from 'react'
import { applyWorkplanOperations, MOVE_TO_TODAY_LABEL, workplanView, type PlanProposal, type PlanRecordList, type PlanRecordOp, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import { EditableText } from '../shared-ui/EditableText'
import { IconButton } from '../shared-ui/icons'
import { localDay } from '../shared-ui/dates'
import { shortDay, STATUS_WORDS } from './Outline'
import { keepFocus } from './keep-focus'

const FIELD_KEYS = { title: 'fieldTitle', notes: 'fieldNotes', doneWhen: 'fieldDoneWhen', status: 'fieldStatus', blockedReason: 'fieldBlockedReason', duration: 'fieldDuration', notBefore: 'fieldNotBefore', due: 'fieldDue', actualStart: 'fieldActualStart', actualFinish: 'fieldActualFinish', owner: 'fieldOwner' } as const
const fieldWord = (k: string): string => (k in FIELD_KEYS ? t(FIELD_KEYS[k as keyof typeof FIELD_KEYS]) : k)
const weekdayNames = (): string[] => [t('daySun'), t('dayMon'), t('dayTue'), t('dayWed'), t('dayThu'), t('dayFri'), t('daySat')]

/** One operation in words. Names come from the plan before and after, so an added task can be named too. */
function opLine(op: WorkplanOperation, before: Workplan, after: Workplan): string {
  const name = (id: string): string => `"${(after.tasks.find((t) => t.id === id) ?? before.tasks.find((t) => t.id === id))?.title ?? id}"`
  const value = (k: string, v: unknown): string => (v === null ? t('cleared') : k === 'status' ? STATUS_WORDS[v as keyof typeof STATUS_WORDS] ?? String(v) : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? shortDay(v) : Array.isArray(v) ? v.join(', ') : String(v))
  const fields = (skip: string[]): string => Object.entries(op).filter(([k]) => !skip.includes(k)).map(([k, v]) => `${fieldWord(k)}: ${value(k, v)}`).join('; ')
  switch (op.op) {
    case 'add_task': return op.parentId ? t('addTaskUnder', { title: op.title, parent: name(op.parentId) }) : t('addTaskNamed', { title: op.title })
    case 'update_task': return t('opChange', { name: name(op.id), fields: fields(['op', 'id']) })
    case 'move_task': return op.parentId ? t('opMoveUnder', { name: name(op.id), parent: name(op.parentId) }) : t('opMove', { name: name(op.id) })
    case 'remove_task': return t('opRemove', { name: name(op.id) })
    case 'add_link': return t('opWaits', { name: name(op.to), other: name(op.from) })
    case 'update_link':
    case 'remove_link': {
      const link = before.links.find((l) => l.id === op.id)
      const which = link ? t('opTheWait', { name: name(link.to.id), other: name(link.from.id) }) : t('opADependency')
      return op.op === 'remove_link' ? t('opRemove', { name: which }) : t('opChangeLink', { name: which })
    }
    case 'set_calendar': {
      const day = (v: string | null): string => (v === null ? t('none') : shortDay(v))
      const parts = [
        op.projectStart !== undefined && t('opProjectStart', { day: day(op.projectStart) }),
        op.deadline !== undefined && t('opDeadline', { day: day(op.deadline) }),
        op.workingDays && t('opWorkingDays', { days: op.workingDays.map((d) => weekdayNames()[d]!).join(', ') }),
        op.holidays && t('opHolidays', { days: op.holidays.map(shortDay).join(', ') || t('none') }),
      ].filter(Boolean)
      return t('opSet', { parts: parts.join(', ') })
    }
    case 'update_plan': {
      const parts = [op.title !== undefined && t('opTitle', { value: op.title }), op.goal !== undefined && t('opGoal', { value: op.goal ?? '' }), op.doneMeans !== undefined && t('opDoneMeans', { value: op.doneMeans ?? '' })].filter(Boolean)
      return t('opSet', { parts: parts.join(', ') })
    }
    default: return t('changeThePlan')
  }
}

/** The computed dates of a task in words; nothing without a project start. */
function datesOf(plan: Workplan, id: string): string {
  const view = workplanView(plan, localDay())
  const s = view.schedule.ok ? view.schedule.tasks[id] : undefined
  return s?.start && s.finish ? `${shortDay(s.start)} – ${shortDay(s.finish)}` : ''
}

/** A task moved to another date, shown as the dates it had and the dates it would get. */
function movedLine(plan: PlanProposal, id: string): string {
  return `${plan.after.tasks.find((t) => t.id === id)?.title || t('untitledTask')}: ${datesOf(plan.before, id)} → ${datesOf(plan.after, id)}`
}

/** Tasks of the plan that the proposal would change or remove. */
export function changedTasks(p: PlanProposal): Set<string> {
  const after = new Map(p.after.tasks.map((t) => [t.id, JSON.stringify(t)]))
  const ids = new Set(p.before.tasks.filter((t) => after.get(t.id) !== JSON.stringify(t)).map((t) => t.id))
  const links = (plan: Workplan) => new Set(plan.links.map((l) => `${l.to.id}\n${JSON.stringify(l)}`))
  const [was, is] = [links(p.before), links(p.after)]
  for (const l of [...was].filter((x) => !is.has(x)).concat([...is].filter((x) => !was.has(x)))) ids.add(l.split('\n')[0]!)
  return ids
}

/** A batch waiting to be accepted: all of it, the ticked part while that still fits the plan, or none. */
export function ProposalPanel({ proposal, busy, onAccept, onReject }: { proposal: PlanProposal; busy: boolean; onAccept: (ops: WorkplanOperation[]) => void; onReject: () => void }): React.JSX.Element {
  const [left, setLeft] = useState<{ of: PlanProposal; out: Set<number> }>({ of: proposal, out: new Set() })
  const out = left.of === proposal ? left.out : new Set<number>()
  // Closing an issue goes with its fix and is not a choice of its own.
  const listed = proposal.change.ops.map((op, i) => ({ op, i })).filter(({ op }) => op.op !== 'close_issue')
  const chosen = proposal.change.ops.filter((_, i) => !out.has(i))
  const moving = proposal.label === MOVE_TO_TODAY_LABEL
  // What the ticked moves carry along through the dependencies.
  const carried = !moving ? [] : (() => {
    const done = applyWorkplanOperations(proposal.before, chosen, { by: 'model' })
    if (!done.ok) return []
    const after = { ...proposal, after: done.plan }
    const own = new Set(proposal.change.ops.map((op) => ('id' in op ? op.id : '')))
    return done.plan.tasks.filter((t) => !own.has(t.id) && !done.plan.tasks.some((c) => c.parentId === t.id) && datesOf(proposal.before, t.id) !== datesOf(done.plan, t.id)).map((t) => movedLine(after, t.id))
  })()
  const fits = listed.some(({ i }) => !out.has(i)) && applyWorkplanOperations(proposal.before, chosen, { by: 'model' }).ok
  return (
    <section className="plan-proposal" aria-label={t('proposedChanges')}>
      <p>{proposal.line}</p>
      <ul>
        {listed.map(({ op, i }) => (
          <li key={i}>
            <label>
              <input type="checkbox" checked={!out.has(i)} onChange={() => { const next = new Set(out); if (!next.delete(i)) next.add(i); setLeft({ of: proposal, out: next }) }} />
              {moving && op.op === 'update_task' ? movedLine(proposal, op.id) : opLine(op, proposal.before, proposal.after)}
            </label>
          </li>
        ))}
      </ul>
      {carried.length > 0 && <p className="write__muted">{t('movingWithThem', { carried: carried.join('; ') })}</p>}
      {!fits && <p className="write__muted">{t('theTickedChangesCannotBe')}</p>}
      <div className="plan-proposal__act">
        <button type="button" className="plan-primary" disabled={busy || !fits} onClick={() => onAccept(chosen)}>{t('accept')}</button>
        <button type="button" className="write__link" disabled={busy} onClick={onReject}>{t('reject')}</button>
      </div>
    </section>
  )
}

const LISTS: { list: PlanRecordList; title: string; one: string }[] = [
  { list: 'decisions', get title() { return t('decisions') }, get one() { return t('oneDecision') } },
  { list: 'constraints', get title() { return t('constraints') }, get one() { return t('oneConstraint') } },
  { list: 'assumptions', get title() { return t('assumptions') }, get one() { return t('oneAssumption') } },
  { list: 'questions', get title() { return t('openQuestions') }, get one() { return t('oneQuestion') } },
]

/** The plan's record: click a line to change it, or remove it. */
export function DecisionsPanel({ plan, onOp }: { plan: Workplan; onOp: (op: PlanRecordOp, ...args: string[]) => unknown }): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const remove = (op: PlanRecordOp, id: string): void => {
    const at = LISTS.flatMap(({ list }) => plan.record[list]).findIndex((e) => e.id === id)
    const left = (): Element[] => Array.from(root.current?.querySelectorAll('[aria-label^="Remove "]') ?? [])
    void Promise.resolve(onOp(op, id)).then(() => keepFocus(() => left()[at], () => left()[at - 1], () => root.current))
  }
  if (LISTS.every(({ list }) => plan.record[list].length === 0)) return <div ref={root} tabIndex={-1}><p className="write__muted">{t('nothingRecordedYetWhatYou')}</p></div>
  return (
    <div ref={root} tabIndex={-1}>
      {LISTS.filter(({ list }) => plan.record[list].length > 0).map(({ list, title, one }) => (
        <section key={list} aria-label={title}>
          <h3>{title}</h3>
          <ul className="write__rows">
            {plan.record[list].map((e) => (
              <li key={e.id} className="plan-row">
                <EditableText key={e.id} draftKey={`plan:${plan.id}:${list}:${e.id}`} value={e.text} label={one} onSave={(text) => onOp(`edit${one}` as PlanRecordOp, e.id, text)} />
                <IconButton label={t('remove', { one: one.toLowerCase(), text: e.text })} icon="close" onClick={() => remove(`delete${one}` as PlanRecordOp, e.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** What a review by the model found: fix it, dismiss it, or bring a dismissed one back. */
export function ReviewIssues({ plan, busy, onShow, onFix, onOp }: { plan: Workplan; busy: boolean; onShow: (id: string) => void; onFix: (issueId: string) => void; onOp: (op: PlanRecordOp, ...args: string[]) => unknown }): React.JSX.Element | null {
  const found = plan.issues.filter((i) => i.kind !== undefined)
  if (found.length === 0) return null
  /** Dismiss and Reopen replace the button pressed: the keyboard stays on the same finding. */
  const act = (button: HTMLElement, op: PlanRecordOp, id: string): void => {
    const line = button.closest('li')
    void Promise.resolve(onOp(op, id)).then(() => keepFocus(() => line?.querySelector('button.write__link:not(.plan-row__name)')))
  }
  return (
    <section aria-label={t('reviewFindings')}>
      <h3>{t('fromTheReview')}</h3>
      <ul className="write__rows">
        {found.map((i) => (
          <li key={i.id}>
            {i.taskIds[0] && plan.tasks.some((t) => t.id === i.taskIds[0]) ? <button type="button" className="write__link plan-row__name" onClick={() => onShow(i.taskIds[0]!)}>{i.text}</button> : <span className={i.dismissed ? 'write__muted' : undefined}>{i.text}</span>}
            {i.dismissed ? (
              <button type="button" className="write__link" onClick={(e) => act(e.currentTarget, 'reopenIssue', i.id)}>{t('reopen')}</button>
            ) : (
              <>
                {i.ops?.length ? <button type="button" className="write__link" disabled={busy} onClick={() => onFix(i.id)}>{t('fix')}</button> : null}
                <button type="button" className="write__link" onClick={(e) => act(e.currentTarget, 'dismissIssue', i.id)}>{t('dismiss')}</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
