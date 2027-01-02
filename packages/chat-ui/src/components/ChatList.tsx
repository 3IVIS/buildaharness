import { groupConversationsByDay, type Conversation } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'
import { useFilePicker } from '../shared-ui/useFilePicker'
import { t } from '../messages/chat-list'

interface Props {
  conversations: readonly Conversation[]
  currentId: string
  busy: boolean
  onNew: () => void
  onOpen: (id: string) => void
  onDelete: (conversation: Conversation) => void
  onSearch: () => void
  /** A conversation saved as Markdown, to bring back as a chat of its own. */
  onImport?: (file: File) => void
  /** Drawn above the list (which project is shown). */
  filter?: React.ReactNode
  /** Only one project's chats are shown: an empty list then says where the others are. */
  filtered?: boolean
}

/** The saved conversations, newest first, grouped by day. A conversation is renamed by clicking its title above the messages. */
export function ChatList({ conversations, currentId, busy, onNew, onOpen, onDelete, onSearch, onImport, filter, filtered }: Props): React.JSX.Element {
  const picker = useFilePicker({ accept: '.md,.markdown,.txt,text/markdown,text/plain', label: t('chooseFile'), onFile: (file) => onImport?.(file) })
  return (
    <div className="chat-list">
      <div className="chat-list__head">
        <h2 className="write__panehead">{t('chats')}</h2>
        <span className="chat-list__actions">
          {onImport && <button type="button" className="write__link" disabled={busy} onClick={picker.pick}>{t('import')}</button>}
          <button type="button" className="write__link" onClick={onSearch}>{t('search')}</button>
        </span>
        {picker.input}
      </div>
      {filter}
      <button type="button" className="chat-list__new" disabled={busy} onClick={onNew}>{t('newChat')}</button>
      {conversations.length === 0 && <p className="write__muted">{filtered ? t('noneInProject') : t('listedHere')}</p>}
      {groupConversationsByDay(conversations, new Date()).map((group) => (
        <section key={group.label} aria-label={group.label}>
          <h3 className="chat-list__day">{group.label}</h3>
          <ul>
            {group.items.map((c) => (
              <li key={c.id} className={c.id === currentId ? 'is-current' : ''}>
                <button type="button" className="chat-list__title" aria-current={c.id === currentId ? 'true' : undefined} disabled={busy} onClick={() => onOpen(c.id)}>{c.title}</button>
                <IconButton label={t('deleteNamed', { title: c.title })} icon="close" className="chat-list__delete" disabled={busy} onClick={() => onDelete(c)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
