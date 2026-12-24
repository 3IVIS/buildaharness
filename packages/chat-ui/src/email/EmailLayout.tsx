import { useEffect, useRef, useState } from 'react'
import { AppShell } from '../shared-ui/AppShell'
import type { ChatPaneProps } from '../shared-ui/ChatPane'
import { Splitter } from '../shared-ui/Splitter'
import { useLayout } from '../shared-ui/useLayout'
import type { AppId } from '../app-switch'
import { CHAT_DEFAULT, readerPlacement, type LayoutMode } from './email-layout'
import { MailIcon, MAIL_ICONS } from './mail-ui'
import { EmptyState } from './ReaderEmpty'
import './email.css'

interface Props {
  appSwitch?: (target: AppId) => void
  /** The header's own controls (the search box). */
  actions?: React.ReactNode
  /** Shown under the header (the sample notice). */
  banner?: React.ReactNode
  folders: React.ReactNode
  list: React.ReactNode
  reader: React.ReactNode
  todo?: React.ReactNode
  /** How many to-do items are open; shown as a count on the To do entry. */
  todoCount?: number
  /** The Aielia column: the shared chat pane's props. */
  chat?: Omit<ChatPaneProps, 'shown' | 'onClose'>
  /** Whether a message is open: on a phone the reader replaces the list. */
  readerOpen?: boolean
  /** Changes when something asks for the mail view (a search typed, a message opened): a panel over the mail then gives way. */
  showMail?: string
  /** Closes the open message (the back arrow where the reader hides the list). */
  onBack?: () => void
}

const SIZES_KEY = 'aielia-email-layout'
/** The list's size the person dragged it to, kept between sessions. A browser without storage just starts from the default. */
function loadList(): number | undefined {
  try {
    const n = (JSON.parse(localStorage.getItem(SIZES_KEY) ?? '{}') as { list?: unknown }).list
    return typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 4000 ? n : undefined
  } catch { return undefined }
}
const saveList = (list: number | undefined): void => { try { localStorage.setItem(SIZES_KEY, JSON.stringify(list === undefined ? {} : { list })) } catch { /* the sizes are only kept for this visit */ } }

const store = { getItem: (k: string): string | null => { try { return localStorage.getItem(k) } catch { return null } }, setItem: (k: string, v: string): void => { try { localStorage.setItem(k, v) } catch { /* for this visit only */ } }, removeItem: (k: string): void => { try { localStorage.removeItem(k) } catch { /* nothing kept */ } } }

/**
 * The Email page on the shared app frame: header with the app switcher, a rail with Folders and To do, the mail (list and reader) in the middle and the
 * shared chat pane beside it. The reader sits beside the list where the mail pane is wide enough, below it where it is not, and in its place on a phone.
 */
export function EmailLayout({ appSwitch, actions, banner, folders, list, reader, todo, todoCount = 0, chat, readerOpen = false, showMail, onBack }: Props): React.JSX.Element {
  const mode: LayoutMode = useLayout()
  const [listSize, setListState] = useState(loadList)
  const setListSize = (v: number | undefined): void => { const n = v === undefined ? undefined : Math.round(v); setListState(n); saveList(n) }
  // The mail pane's own width decides where the reader goes: the panels beside it take room from it.
  const mail = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = mail.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [mode])
  const placement = mode === 'phone' ? 'replace' : width > 0 ? (width >= 720 ? 'beside' : 'below') : readerPlacement(mode, window.innerWidth, CHAT_DEFAULT, false)

  // Where a panel covers the mail (phone and tablet), asking for the mail closes it. On a desktop the panel stays beside it.
  const [goTo, setGoTo] = useState<{ tab: string }>()
  const giveWay = (): void => { if (mode !== 'desktop') setGoTo({ tab: 'main' }) }
  useEffect(() => { if (showMail) giveWay() }, [showMail]) // eslint-disable-line react-hooks/exhaustive-deps

  const back = readerOpen && placement !== 'beside'
  return (
    <AppShell
      app="email" className="email-shell" {...(appSwitch ? { appSwitch } : {})} {...(actions ? { actions } : {})} notice={banner} {...(goTo ? { goTo } : {})} store={store}
      tabs={[
        { id: 'folders', label: 'Folders', icon: MAIL_ICONS.folder },
        { id: 'todo', label: 'To do', icon: MAIL_ICONS.todo, badge: todoCount, ...(todoCount > 0 ? { name: `To do, ${todoCount} open`, badgeLabel: `${todoCount} open` } : {}) },
      ]}
      mainTab={{ label: 'Email', icon: MAIL_ICONS.mail }} chatIcon={MAIL_ICONS.chat} chatLabel="Aielia" {...(chat ? { chat } : {})}
      panel={(tab) => tab === 'folders'
        ? <div className="email__tree" onClick={giveWay}>{folders}</div>
        : <div className="email__todo" onClickCapture={(e) => { if ((e.target as Element).closest('.email-todo__title, .email-todo__follow-up')) giveWay() }}>{todo ?? <EmptyState icon="todo" title="Nothing to do yet" text="Once Aielia has sorted your mail, the messages that need you show up here, with the reason for each." />}</div>}
    >
      <div className={`email email--${mode}`} data-layout={mode} data-reader={placement} data-open={readerOpen}>
        {back && <div className="email__phonebar"><button type="button" className="email__iconbtn" aria-label="Back to the list" title="Back" onClick={onBack}><MailIcon name="back" /></button></div>}
        <div className="email__mail" ref={mail}>
          <div
            className="email__list"
            hidden={mode === 'phone' && readerOpen}
            ref={listRef}
            style={placement === 'beside' && listSize ? { width: listSize } : placement === 'below' && readerOpen && listSize ? { height: listSize, minHeight: 0 } : undefined}
          >{list}</div>
          {(placement === 'beside' || (placement === 'below' && readerOpen)) && (
            <Splitter
              label={placement === 'beside' ? 'Message list width' : 'Message list height'}
              axis={placement === 'beside' ? 'x' : 'y'}
              grow={1}
              className={placement === 'beside' ? 'email__split email__split--list' : 'email__split email__split--listy'}
              measure={() => (placement === 'beside' ? listRef.current?.getBoundingClientRect().width : listRef.current?.getBoundingClientRect().height) || listSize || 360}
              limits={() => {
                const box = mail.current?.getBoundingClientRect()
                return placement === 'beside' ? { min: 240, max: Math.max(240, (box?.width || 900) - 320) } : { min: 120, max: Math.max(120, (box?.height || 700) - 180) }
              }}
              onSize={setListSize}
              onReset={() => setListSize(undefined)}
            />
          )}
          <div className="email__reader" hidden={mode === 'phone' && !readerOpen}>{reader}</div>
        </div>
      </div>
    </AppShell>
  )
}
