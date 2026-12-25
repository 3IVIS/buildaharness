import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '../shared-ui/AppShell'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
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
  /** Closes the open message (the back arrow where the reader takes the list's place). */
  onBack?: () => void
  /** What is typed in the search box: where the message has taken the list's place, typing closes it so the results are seen. */
  search?: string
}

/** The controls of a To do item that open its message. */
const TODO_OPENERS = '.email-todo__title, .email-todo__follow-up'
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
 * shared chat pane beside it. The reader sits beside the list where the mail pane is wide enough, and in its place where it is not.
 */
export function EmailLayout({ appSwitch, actions, banner, folders, list, reader, todo, todoCount = 0, chat, readerOpen = false, showMail, onBack, search }: Props): React.JSX.Element {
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
  // Too narrow for the two side by side: the open message takes the list's place (stacked, each got a short strip with its own scrolling).
  const beside = mode !== 'phone' && (width > 0 ? width >= 720 : readerPlacement(mode, window.innerWidth, CHAT_DEFAULT, false) === 'beside')
  const placement = beside ? 'beside' : 'replace'

  // Where a panel covers the mail (phone and tablet), asking for the mail closes it. On a desktop the panel stays beside it.
  const [goTo, setGoTo] = useState<{ tab: string }>()
  const giveWay = (): void => { if (mode !== 'desktop') setGoTo({ tab: 'main' }) }
  useEffect(() => { if (showMail) giveWay() }, [showMail]) // eslint-disable-line react-hooks/exhaustive-deps

  const back = readerOpen && !beside
  // the browser's Back returns from an open message as the arrow does
  useBackCloses(back, () => onBack?.(), BACK_VIEW)
  const backButton = useRef<HTMLButtonElement>(null)
  /** The words of the To do item the open message was opened from, and of the one to give the keyboard back to. */
  const fromTodo = useRef<string>()
  const refocus = useRef<string>()

  const searched = search?.trim() ?? ''
  useEffect(() => {
    if (!searched || !back) return
    fromTodo.current = undefined
    onBack?.()
  }, [searched]) // eslint-disable-line react-hooks/exhaustive-deps

  const todoPanel = useRef<HTMLDivElement | null>(null)
  /** Gives the keyboard to the remembered To do item, once its panel is there. */
  const focusItem = useCallback((): void => {
    const item = refocus.current
    const el = todoPanel.current
    if (!item || !el?.isConnected) return
    refocus.current = undefined
    Array.from(el.querySelectorAll<HTMLElement>(TODO_OPENERS)).find((b) => b.textContent === item)?.focus()
  }, [])
  const todoShown = useCallback((el: HTMLDivElement | null): void => { todoPanel.current = el; focusItem() }, [focusItem])

  // Where the message takes the list's place, what had the keyboard goes off the screen: it is handed to the back arrow, and on closing to the
  // list, or to the To do item the message was opened from.
  const wasBack = useRef(false)
  useEffect(() => {
    const was = wasBack.current
    wasBack.current = back
    if (back === was) return
    const at = document.activeElement
    const lost = !at || at === document.body || !!at.closest('[hidden]')
    if (back) {
      // Opened from To do, the item pressed is still there for a moment before its panel gives way.
      if (!lost && !(mode !== 'desktop' && at.closest('.email__todo'))) return
      // On a phone the mail is still behind the panel the message was opened from, for a frame or two.
      const take = (frames: number): void => {
        const now = document.activeElement
        // Something on screen took the keyboard meanwhile (a composer's box): it keeps it.
        if (frames < 10 && now && now !== document.body && !now.closest('[hidden]') && !(mode !== 'desktop' && now.closest('.email__todo'))) return
        backButton.current?.focus({ preventScroll: true })
        if (document.activeElement !== backButton.current && frames > 0) requestAnimationFrame(() => take(frames - 1))
      }
      take(10)
      return
    }
    if (readerOpen) return
    const item = fromTodo.current
    fromTodo.current = undefined
    if (item) {
      refocus.current = item
      setGoTo({ tab: 'todo' })
      // Beside a desktop's mail the panel may never have left.
      focusItem()
    } else if (lost) listRef.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus({ preventScroll: true })
  }, [back]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <AppShell
      app="email" className="email-shell" {...(appSwitch ? { appSwitch } : {})} {...(actions ? { actions } : {})} notice={banner} {...(goTo ? { goTo } : {})} store={store}
      tabs={[
        { id: 'folders', label: 'Folders', icon: MAIL_ICONS.folder },
        { id: 'todo', label: 'To do', icon: MAIL_ICONS.todo, badge: todoCount, ...(todoCount > 0 ? { name: `To do, ${todoCount} open`, badgeLabel: `${todoCount} open` } : {}) },
      ]}
      mainTab={{ label: 'Email', icon: MAIL_ICONS.mail }} chatIcon={MAIL_ICONS.chat} {...(chat ? { chat } : {})}
      panel={(tab) => tab === 'folders'
        ? <div className="email__tree" onClick={() => { fromTodo.current = undefined; giveWay() }}>{folders}</div>
        : <div
            className="email__todo" ref={todoShown}
            onClickCapture={(e) => {
              const opener = (e.target as Element).closest(TODO_OPENERS)
              if (!opener) return
              if (!beside) fromTodo.current = opener.textContent ?? undefined
              giveWay()
            }}
          >{todo ?? <EmptyState icon="todo" title="Nothing to do yet" text="Once Aielia has sorted your mail, the messages that need you show up here, with the reason for each." />}</div>}
    >
      <div className={`email email--${mode}`} data-layout={mode} data-reader={placement} data-open={readerOpen}>
        {back && <div className="email__phonebar"><button ref={backButton} type="button" className="email__iconbtn" aria-label="Back to the list" title="Back" onClick={onBack}><MailIcon name="back" /></button></div>}
        <div className="email__mail" ref={mail}>
          <div
            className="email__list"
            hidden={!beside && readerOpen}
            ref={listRef}
            onClickCapture={() => { fromTodo.current = undefined }}
            style={beside && listSize ? { width: listSize } : undefined}
          >{list}</div>
          {beside && (
            <Splitter
              label="Message list width"
              axis="x"
              grow={1}
              className="email__split email__split--list"
              measure={() => listRef.current?.getBoundingClientRect().width || listSize || 360}
              limits={() => ({ min: 240, max: Math.max(240, (mail.current?.getBoundingClientRect().width || 900) - 320) })}
              onSize={setListSize}
              onReset={() => setListSize(undefined)}
            />
          )}
          <div className="email__reader" hidden={!beside && !readerOpen}>{reader}</div>
        </div>
      </div>
    </AppShell>
  )
}
