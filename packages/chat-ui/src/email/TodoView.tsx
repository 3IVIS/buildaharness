import { useDismiss } from '../shared-ui/useDismiss'
import { MailIcon } from './mail-ui'
import { TODO_GROUP_LABEL, type ScoredTodo, type TodoGroup } from '@buildaharness/aielia'
import { FOLLOW_UP_DAYS } from '@buildaharness/runtime/mail'
import { folderGroups, plainTodoReason, reasonFor, smartFolders, type SmartFolderId } from './todo-view'

interface ViewProps {
  items: readonly ScoredTodo[]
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
}

/** The to-do list as the four groups; each item shows its reason, and can be dragged (or moved with the select) to another group. */
export function TodoView({ items, folder = 'smart:todo', onOpenThread, onMove, onNotUrgent, followDays, onFollowDays, onFollowUp, onNoReply, onTask }: ViewProps): React.JSX.Element {
  const groups = folderGroups(items, folder)
  return (
    <div className="email-todo">
      {followDays !== undefined && onFollowDays && (
        <label className="email-todo__follow">Bring back unanswered mail after
          <select aria-label="Bring back unanswered mail after" value={String(followDays)} onChange={(e) => onFollowDays(e.target.value === 'off' ? 'off' : Number(e.target.value))}>
            {FOLLOW_UP_DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}
            <option value="off">Off</option>
          </select>
        </label>
      )}
      {items.length === 0 && <p className="email-todo__empty">Nothing on the list yet. It fills when Aielia has reviewed your mail: choose “Update my To do list” in the chat’s task box.</p>}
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
                <span className="email-todo__reason">{plainTodoReason(i.reason)}</span>
                <TodoMenu item={i} {...{ onMove, onNotUrgent, onFollowUp, onNoReply, onTask }} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** Everything that can be done with one item, behind one button. */
function TodoMenu({ item: i, onMove, onNotUrgent, onFollowUp, onNoReply, onTask }: { item: ScoredTodo } & Pick<ViewProps, 'onMove' | 'onNotUrgent' | 'onFollowUp' | 'onNoReply' | 'onTask'>): React.JSX.Element {
  const box = useDismiss()
  const then = (run: (i: ScoredTodo) => void) => (): void => { box.current?.removeAttribute('open'); run(i) }
  const waiting = i.kind === 'waiting' && !!i.sentAt
  return (
    <details className="email-todo__menu" ref={box}>
      <summary aria-label={`Actions for ${i.title}`} title="Actions"><MailIcon name="more" /></summary>
      <div className="email-todo__items">
        <label>Group
          <select aria-label={`Move ${i.title}`} value={i.group} onChange={(e) => { box.current?.removeAttribute('open'); onMove?.(i, e.target.value as TodoGroup) }}>
            {(Object.keys(TODO_GROUP_LABEL) as TodoGroup[]).map((k) => <option key={k} value={k}>{TODO_GROUP_LABEL[k]}</option>)}
          </select>
        </label>
        {waiting && onFollowUp && <button type="button" className="email-todo__follow-up" aria-label={`Draft a follow-up: ${i.title}`} onClick={then(onFollowUp)}>Draft follow-up</button>}
        {waiting && onNoReply && <button type="button" aria-label={`No reply needed: ${i.title}`} onClick={then(onNoReply)}>No reply needed</button>}
        {!waiting && i.group !== 'can_wait' && <button type="button" aria-label={`Not urgent: ${i.title}`} onClick={then((x) => onNotUrgent?.(x))}>Not urgent</button>}
        {onTask && <button type="button" aria-label={`Turn into a task: ${i.title}`} onClick={then(onTask)}>Turn into a task</button>}
      </div>
    </details>
  )
}

/** The smart folders for the folder tree. */
export function SmartFolders({ items, active, onSelect }: { items: readonly ScoredTodo[]; active?: SmartFolderId; onSelect: (id: SmartFolderId) => void }): React.JSX.Element {
  return (
    <ul aria-label="Smart folders">
      {smartFolders(items).map((f) => (
        <li key={f.id}>
          <button type="button" aria-current={active === f.id ? 'true' : undefined} onClick={() => onSelect(f.id)}>{f.name} ({f.count})</button>
        </li>
      ))}
    </ul>
  )
}

/** The strip above the reader saying why the open thread is on the list. Renders nothing when it is not. */
export function ReasonStrip({ items, threadId }: { items: readonly ScoredTodo[]; threadId?: string }): React.JSX.Element | null {
  const r = threadId ? reasonFor(items, threadId) : undefined
  if (!r) return null
  return <div className="email-reason" role="note" data-group={r.group}><strong>{TODO_GROUP_LABEL[r.group]}.</strong> {plainTodoReason(r.text)}</div>
}
