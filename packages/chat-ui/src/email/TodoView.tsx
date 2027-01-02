import { t } from '../messages/email'
import { useEffect, useRef } from 'react'
import { ConfirmBar } from './PhoneParts'
import { RowMenu } from '../shared-ui/RowMenu'
import { MailIcon } from './mail-ui'
import { TODO_GROUP_LABEL, todoGroupLabel, type ScoredTodo, type TodoGroup } from '@buildaharness/aielia'
import { FOLLOW_UP_DAYS } from '@buildaharness/runtime/mail'
import { folderGroups, reasonFor, type SmartFolderId } from '@buildaharness/aielia'
import { plainTodoReason } from '@buildaharness/runtime/mail'
import { ExportMenu } from '../shared-ui/ExportMenu'
import { exportText, TEXT_CHOICES } from '../shared-ui/export-document'
import { todoDocument } from './mail-document'

interface ViewProps {
  items: readonly ScoredTodo[]
  /** Who the item's conversation is with ("From Ada"), shown under its title. */
  who?: (item: ScoredTodo) => string | undefined
  folder?: SmartFolderId
  onOpenThread?: (threadId: string) => void
  /** A drag to another group, or the keyboard move; the caller records the correction. */
  onMove?: (item: ScoredTodo, group: TodoGroup) => void
  onNotUrgent?: (item: ScoredTodo) => void
  /** Hands the item to Plan as a task. Absent where Plan cannot be reached. */
  onTask?: (item: ScoredTodo) => void
  /** How long unanswered mail waits before it is listed, or 'off'. */
  followDays?: number | 'off'
  onFollowDays?: (days: number | 'off') => void
  /** Draft a follow-up on a waiting item; nothing is sent. */
  onFollowUp?: (item: ScoredTodo) => void
  onNoReply?: (item: ScoredTodo) => void
  /** The way back from the last thing done here: this panel can cover the mail, where the other Undo bar is. */
  last?: { text: string; itemId: string; onUndo: () => void }
}

/** The to-do list as the four groups; each item shows its reason, and can be dragged (or moved with the select) to another group. */
export function TodoView({ items, folder = 'smart:todo', onOpenThread, onMove, onNotUrgent, followDays, onFollowDays, onFollowUp, onNoReply, onTask, who, last }: ViewProps): React.JSX.Element {
  const groups = folderGroups(items, folder)
  // A choice redraws the list and takes the menu with it: the keyboard goes to the same item's button, or to the one now in its place.
  const root = useRef<HTMLDivElement>(null)
  const chosen = useRef<{ id: string; at: number }>()
  const summaries = (): HTMLElement[] => Array.from(root.current?.querySelectorAll<HTMLElement>('.email-todo__menu > summary') ?? [])
  const remember = (id: string): void => { chosen.current = { id, at: summaries().findIndex((s) => s.closest('li')?.dataset.item === id) } }
  useEffect(() => {
    const was = chosen.current
    if (!was) return
    chosen.current = undefined
    const all = summaries()
    const next = all.find((s) => s.closest('li')?.dataset.item === was.id) ?? all[Math.min(was.at, all.length - 1)]
    if (next) next.focus()
    else root.current?.focus()
  })
  return (
    <div className="email-todo" ref={root} tabIndex={-1}>
      {followDays !== undefined && onFollowDays && (
        <label className="email-todo__follow">{t('bringBackUnansweredMailAfter')}
          <select aria-label={t('bringBackUnansweredMailAfter')} value={String(followDays)} onChange={(e) => onFollowDays(e.target.value === 'off' ? 'off' : Number(e.target.value))}>
            {FOLLOW_UP_DAYS.map((d) => <option key={d} value={d}>{t('days', { d })}</option>)}
            <option value="off">{t('off')}</option>
          </select>
        </label>
      )}
      {items.length > 0 && (
        <ExportMenu className="email-todo__save" text={t('saveTheList')} choices={TEXT_CHOICES}
          onExport={(format) => void exportText(format, todoDocument(groups), { title: t('toDoHeading'), generator: t('aieliaEmail') })} />
      )}
      {items.length === 0 && <p className="email-todo__empty">{t('nothingOnTheListYet')}</p>}
      {items.length > 0 && groups.map((g) => (
        <section
          key={g.group} aria-label={g.label} data-group={g.group}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const dragged = items.find((i) => i.id === e.dataTransfer.getData('text/plain'))
            if (dragged) onMove?.(dragged, g.group)
          }}
        >
          <h3>{g.label} ({g.items.length})</h3>
          <ul>
            {g.items.map((i) => (
              <li key={i.id} draggable data-item={i.id} onDragStart={(e) => e.dataTransfer.setData('text/plain', i.id)}>
                <button type="button" className="email-todo__title" onClick={() => i.threadId && onOpenThread?.(i.threadId)}>{i.title}</button>
                {who?.(i) && <span className="email-todo__reason">{who(i)}</span>}
                <span className="email-todo__reason">{plainTodoReason(i.reason)}</span>
                <TodoMenu item={i} {...{ onMove, onNotUrgent, onFollowUp, onNoReply, onTask }} onChosen={() => remember(i.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {last && (
        <div className="mail-done email-todo__undo">
          {/* The keyboard follows the item back to where it was. */}
          <ConfirmBar text={last.text} onUndo={() => { chosen.current = { id: last.itemId, at: 0 }; last.onUndo() }} />
        </div>
      )}
    </div>
  )
}

/** Everything that can be done with one item, behind one button. */
function TodoMenu({ item: i, onMove, onNotUrgent, onFollowUp, onNoReply, onTask, onChosen }: { item: ScoredTodo; onChosen: () => void } & Pick<ViewProps, 'onMove' | 'onNotUrgent' | 'onFollowUp' | 'onNoReply' | 'onTask'>): React.JSX.Element {
  const then = (run: (i: ScoredTodo) => void, stays = true) => (e: React.SyntheticEvent): void => { e.currentTarget.closest('details')?.removeAttribute('open'); if (stays) onChosen(); run(i) }
  const waiting = i.kind === 'waiting' && !!i.sentAt
  return (
    <RowMenu label={t('actionsFor', { title: i.title })} title={t('actions')} summary={<MailIcon name="more" />} base="" className="email-todo__menu" bodyClass="email-todo__items" keepOpen walkFields>
        <label>{t('group')}
          <select aria-label={t('move2', { title: i.title })} value={i.group} onChange={(e) => then((x) => onMove?.(x, e.target.value as TodoGroup))(e)}>
            {(Object.keys(TODO_GROUP_LABEL) as TodoGroup[]).map((k) => <option key={k} value={k}>{todoGroupLabel(k)}</option>)}
          </select>
        </label>
        {waiting && onFollowUp && <button type="button" className="email-todo__follow-up" aria-label={t('draftAFollowUp', { title: i.title })} onClick={then(onFollowUp, false)}>{t('draftFollowUp')}</button>}
        {waiting && onNoReply && <button type="button" aria-label={t('noReplyNeeded2', { title: i.title })} onClick={then(onNoReply)}>{t('noReplyNeeded')}</button>}
        {!waiting && i.group !== 'can_wait' && <button type="button" aria-label={t('notUrgent2', { title: i.title })} onClick={then((x) => onNotUrgent?.(x))}>{t('notUrgent')}</button>}
        {onTask && <button type="button" aria-label={t('turnIntoATask2', { title: i.title })} onClick={then(onTask, false)}>{t('turnIntoATask')}</button>}
    </RowMenu>
  )
}

/** The strip above the reader saying why the open thread is on the list. Renders nothing when it is not. */
export function ReasonStrip({ items, threadId }: { items: readonly ScoredTodo[]; threadId?: string }): React.JSX.Element | null {
  const r = threadId ? reasonFor(items, threadId) : undefined
  if (!r) return null
  return <div className="email-reason" role="note" data-group={r.group}><strong>{todoGroupLabel(r.group)}.</strong> {plainTodoReason(r.text)}</div>
}
