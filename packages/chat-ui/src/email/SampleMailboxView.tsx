import { useEffect, useMemo, useRef, useState } from 'react'
import { InMemoryEmailCache, TASK_DAYS, daysPhrase, searchMail, type MovePlan, type TaskDays, type Message, type ScoredTodo, type SpamView, type WorkbenchEvent } from '@buildaharness/aielia'
import type { SampleMailbox } from './sample-mode'
import { EmailLayout } from './EmailLayout'
import { MessageList } from './MessageList'
import { MailReader } from './MailReader'
import { ReaderEmpty } from './ReaderEmpty'
import { AielaChat, type AielaChatLine, type TaskMenu } from './AielaChat'
import { TodoView } from './TodoView'
import { ProbablySpam } from './ProbablySpam'
import { FilingReview } from './FilingReview'
import { CatchUpResult, DraftResult, RulesResult, SendersResult, SpamResult } from './WorkbenchResults'
import { FolderList, MailIcon } from './mail-ui'
import { AppSwitcher } from '../components/AppSwitcher'
import type { AppId } from '../app-switch'

const SUGGESTIONS = ['Summarise my unread mail', 'What needs a reply this week?', 'Find the receipts']

/** The height of an element, kept up to date, so the windowed message list fills the pane it is in. */
function useHeight(fallback: number): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [h, setH] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => setH(Math.max(120, Math.floor(el.clientHeight))))
    ro.observe(el)
    setH(Math.max(120, Math.floor(el.clientHeight)))
    return () => ro.disconnect()
  }, [])
  return [ref, h]
}

const matches = (m: Message, q: string): boolean => {
  const t = q.trim().toLowerCase()
  return !t || `${m.from.name ?? ''} ${m.from.address} ${m.subject} ${m.textBody}`.toLowerCase().includes(t)
}

/**
 * The sample mailbox: the Inbox of the invented mailbox, and a chat box whose every answer says this is a sample. It uses the same page shell as Write
 * (a title bar with the app switcher, the sample notice) around the three-column mail layout. No model is ever called.
 */
export function SampleMailboxView({ sample, onConnect, appSwitch, activity = [], spendNotice }: { sample: SampleMailbox; onConnect: () => void; /** The way to the other screens (the desktop app, or the hosted pages that name them). */ appSwitch?: (target: AppId) => void; /** What the capabilities are doing, newest last (live mailboxes with a model). */ activity?: readonly WorkbenchEvent[]; /** Why no further AI call can be made (the spending cap), or nothing. */ spendNotice?: () => string | undefined }): React.JSX.Element {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [period, setPeriod] = useState<TaskDays>(7)
  const [lines, setLines] = useState<AielaChatLine[]>([])
  const [openId, setOpenId] = useState<string | undefined>()
  const [query, setQuery] = useState('')
  const [threaded, setThreaded] = useState(true)
  const [serverHits, setServerHits] = useState<{ query: string; messages: Message[]; error?: string } | undefined>()
  const [serverBusy, setServerBusy] = useState(false)
  const [spamHidden, setSpamHidden] = useState<ReadonlySet<string>>(new Set()) // sample only: nothing is stored
  const [spamKept, setSpamKept] = useState<ReadonlySet<string>>(new Set())
  // Live mailbox with a model: the capabilities, run on request, read-only.
  const wb = sample.workbench
  const [running, setRunning] = useState<string | undefined>()
  const [liveTodo, setLiveTodo] = useState<ScoredTodo[] | undefined>()
  const [liveSpam, setLiveSpam] = useState<SpamView | undefined>()
  const say = (text: string, node?: React.ReactNode): void => setLines((l) => [...l, { id: next.current++, from: 'aielia', text, ...(node ? { node } : {}) }])
  const youSay = (text: string): void => setLines((l) => [...l, { id: next.current++, from: 'you', text }])
  // A refused call is counted as a failed one deep inside a task, so the reason is said here.
  const sayIfCapped = (): void => { const why = spendNotice?.(); if (why) say(`${why} Anything that needed the AI after that is missing.`) }
  // Where this task's events start in the activity list, so the chat shows only what the running task does.
  const runFrom = useRef(0)
  const runWb = async (what: string, fn: () => Promise<void>): Promise<void> => {
    if (running) return
    setRunning(what)
    runFrom.current = activity.length
    try { await fn() } catch (e) { say(`${what} failed: ${e instanceof Error ? e.message : String(e)}`) } finally { sayIfCapped(); setRunning(undefined) }
  }
  // The newest running count the task has reported since it started.
  const progress = (() => {
    for (let i = activity.length - 1; i >= Math.min(runFrom.current, activity.length); i--) { const e = activity[i]; if (e?.kind === 'count') return { label: e.label, done: e.done, total: e.total } }
    return undefined
  })()
  const refreshTodo = async (): Promise<ScoredTodo[] | undefined> => { if (!wb) return undefined; const t = await wb.todo(); setLiveTodo(t); return t }
  const todoItems = liveTodo ?? sample.todo
  const spamItems = liveSpam ? liveSpam.rows.map((r) => ({ threadId: r.threadId, subject: r.subject, sender: r.sender, reason: r.reason })) : sample.spam.filter((s) => !spamHidden.has(s.threadId) && !spamKept.has(s.threadId))
  const inbox = sample.folders.find((f) => f.kind === 'inbox')
  const [folderId, setFolderId] = useState<string | undefined>(inbox?.id)
  const folder = sample.folders.find((f) => f.id === folderId) ?? inbox
  // A real mailbox loads each folder's messages on demand; the sample only has its Inbox.
  const [loaded, setLoaded] = useState<Message[] | undefined>()
  const [moved, setMoved] = useState(0) // counts moves and undos, so the open folder is read again
  useEffect(() => {
    if (!sample.loadFolder || !folder) return undefined
    let alive = true
    if (!moved) setLoaded(undefined)
    void sample.loadFolder(folder.id).then((m) => { if (alive) setLoaded(m) })
    return () => { alive = false }
  }, [sample, folder?.id, moved]) // eslint-disable-line react-hooks/exhaustive-deps
  const inFolder = useMemo(() => (sample.loadFolder ? (loaded ?? []) : folder?.kind === 'inbox' ? sample.inbox.filter((m) => !spamHidden.has(m.threadId)) : []), [sample, loaded, folder?.kind, spamHidden])
  const local = useMemo(() => inFolder.filter((m) => matches(m, query)), [inFolder, query])
  // Hits from the mail server for this very query, added after the local ones (nothing already shown is repeated).
  const extra = useMemo(() => (serverHits && serverHits.query === query.trim() ? serverHits.messages.filter((m) => !local.some((l) => l.id === m.id)) : []), [serverHits, query, local])
  const shown = useMemo(() => [...local, ...extra], [local, extra])
  const searchServer = async (): Promise<void> => {
    const q = query.trim()
    if (!q || serverBusy) return
    setServerBusy(true)
    try {
      const r = await searchMail({ text: q }, 'server', { account: sample.provider.account, cache: new InMemoryEmailCache(), provider: sample.provider, limit: 30 })
      setServerHits({ query: q, messages: r.hits.map((h) => h.message), ...(r.serverError ? { error: r.serverError.message } : {}) })
    } finally { setServerBusy(false) }
  }
  const open = (sample.loadFolder ? inFolder : sample.inbox).find((m) => m.id === openId)
  const unread = inFolder.filter((m) => !m.flags.read).length
  const [listBox, listHeight] = useHeight(480)
  const next = useRef(1)

  const send = async (override?: string): Promise<void> => {
    const t = (override ?? text).trim()
    if (!t || busy) return
    setText('')
    setBusy(true)
    const mine: AielaChatLine = { id: next.current++, from: 'you', text: t }
    setLines((l) => [...l, mine])
    try {
      const r = await sample.ask(t)
      setLines((l) => [...l, { id: next.current++, from: 'aielia', text: r.reply }])
    } catch (e) {
      say(`That could not be answered: ${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const openThread = (tid: string): void => { const at = wb?.locate(tid); if (at) { setFolderId(at.folderId); setOpenId(at.messageId) } }
  const canMove = !!wb && (sample.canMove?.() ?? false)
  const mover = wb && canMove
    ? {
        move: async (plan: MovePlan) => { const r = await wb.moveFiled(plan); setMoved((n) => n + 1); return r },
        undo: async (ids: readonly string[]) => { const r = await wb.undoMoves(ids); setMoved((n) => n + 1); return r },
      }
    : undefined
  const runTask = (value: string): void => {
    if (!wb || running) return
    const kind = value
    const asked = period
    const downloaded = sample.windowDays
    // The mailbox holds only what was downloaded. A longer period would silently cover less than it says, so say so and use what is there.
    const days = (downloaded !== undefined && asked > downloaded ? [...TASK_DAYS].reverse().find((d) => d <= downloaded) ?? 1 : asked) as TaskDays
    const cut = days !== asked && ['catchup', 'senders', 'filing', 'spam'].includes(kind ?? '')
    const run = (what: string, ask: string, fn: () => Promise<void>): void => {
      youSay(ask)
      if (cut) say(`Only the last ${daysPhrase(downloaded!)} of this mailbox are downloaded, so this covers the last ${daysPhrase(days)}. To look further back, connect the account again with a longer "Read the last" period. That downloads more mail.`)
      void runWb(what, fn)
    }
    if (kind === 'catchup') run('catch-up', `What needs a response? (last ${daysPhrase(days)})`, async () => { const v = await wb.catchUp(days); say(v.note ?? v.summary.join(' '), <CatchUpResult view={v} onOpen={openThread} />); await refreshTodo() })
    else if (kind === 'senders') run('sorting senders', `Sort my senders by kind (last ${daysPhrase(days)})`, async () => { const v = await wb.senders(days); say(v.note ?? `${v.total} senders sorted.`, <SendersResult view={v} />) })
    else if (kind === 'filing') run('filing suggestions', `Where should my informative mail go? (last ${daysPhrase(days)})`, async () => { const v = await wb.filing(days); say(v.note ?? `${v.informative - v.undecided} of ${v.informative} informative threads have a suggested folder.`, <FilingReview view={v} onOpen={openThread} {...(mover ? { mover } : {})} />) })
    else if (kind === 'spam') run('spam check', `Spam check (last ${daysPhrase(days)})`, async () => { const v = await wb.spam(days); setLiveSpam(v); say(v.note ?? `${v.rows.length} probably spam of ${v.threads} threads.`, <SpamResult view={v} />); await refreshTodo() })
    else if (kind === 'rules') run('rule proposals', 'Propose rules from how my mail is filed', async () => { const v = await wb.ruleProposals(); say(`${v.proposals.length} rule proposals, none applied.`, <RulesResult view={v} />); await refreshTodo() })
    else if (kind === 'todo') run('to do', 'Update my To do list', async () => { const t = await refreshTodo(); say(`To do updated: ${(t ?? []).filter((x) => x.status === 'open').length} open.`) })
    else if (kind === 'draft' && open) {
      const target = open
      run('drafting a reply', `Draft a reply to “${target.subject}”`, async () => {
        const r = await wb.draft(target.threadId)
        say(r.ok ? r.draft.body : `No draft: ${r.reason}`, <DraftResult subject={target.subject} {...(r.ok ? { draft: r.draft } : { refused: r.reason })} />)
      })
    }
  }
  const tasks: TaskMenu | undefined = wb
    ? {
        onPick: runTask,
        period: { label: 'Period', value: String(period), options: TASK_DAYS.map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` })), onChange: (v) => setPeriod(Number(v) as TaskDays) },
        groups: [
          { label: 'Do (uses the period)', options: [
            { value: 'catchup', label: 'Catch up: what needs a response?' },
            { value: 'senders', label: 'Sort senders by kind' },
            { value: 'filing', label: 'Suggest folders for informative mail' },
            { value: 'spam', label: 'Spam check' },
          ] },
          { label: 'More', options: [{ value: 'rules', label: 'Propose rules from my folders' }, { value: 'todo', label: 'Update my To do list' }, ...(open ? [{ value: 'draft', label: 'Draft a reply to the open message' }] : [])] },
        ],
      }
    : undefined

  const folderTitle = folder?.name ?? 'Inbox'
  return (
    <div className="write email-sample">
      <header className="write__bar email-top">
        <h1 className="write__title">
          <a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title="Go to myaielia.com">Aielia</a>{' '}
          {appSwitch ? <AppSwitcher current="email" onSelect={appSwitch} /> : 'Email'}
        </h1>
        <label className="email-search">
          <MailIcon name="search" size={16} />
          <input type="search" aria-label="Search mail" placeholder="Search mail" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </header>
      <EmailLayout
        readerOpen={!!open}
        todoCount={todoItems.filter((t) => t.status === 'open').length}
        todo={<TodoView items={todoItems.filter((t) => t.status === 'open')} onOpenThread={(tid) => setOpenId(sample.inbox.find((m) => m.threadId === tid)?.id)} />}
        title={folderTitle}
        onBack={() => setOpenId(undefined)}
        banner={
          sample.live ? (
            <div className="write__sample" role="note">
              <span className="write__sample-text"><strong>{sample.live.label}</strong> {canMove ? 'Aielia moves mail only when you confirm it, and you can undo. Nothing is sent or deleted.' : 'Read-only: nothing is sent or changed.'}</span>
              <button type="button" className="write__sample-add" onClick={onConnect}>Connect another way</button>
            </div>
          ) : (
          <div className="write__sample" role="note">
            <span className="write__sample-text"><strong>Sample.</strong> These messages are invented. Connect your mail and your AI to use Aielia on your own.</span>
            <button type="button" className="write__sample-add" onClick={onConnect}>Connect</button>
          </div>
          )
        }
        railIcons={<FolderList folders={sample.folders} activeId={folder?.id} onSelect={setFolderId} compact />}
        folders={<FolderList folders={sample.folders} activeId={folder?.id} onSelect={setFolderId} />}
        list={
          <div className="mailpane">
            <div className="mailpane__head">
              <h2>{folderTitle}</h2>
              <span className="mailpane__meta">{query.trim() ? `${shown.length} found${extra.length ? ` (${extra.length} from the server)` : ''}` : unread > 0 ? `${unread} unread` : `${inFolder.length} messages`}</span>
              <button type="button" className="email__iconbtn mailpane__threads" aria-pressed={threaded} aria-label="Group into conversations" title={threaded ? 'Showing conversations: click for single messages' : 'Showing single messages: click to group into conversations'} onClick={() => setThreaded((v) => !v)}>
                <MailIcon name="chat" size={16} />
              </button>
            </div>
            {query.trim() && (sample.live?.serverSearch ?? true) && serverHits?.query !== query.trim() && <button type="button" className="mailpane__server" disabled={serverBusy} onClick={() => void searchServer()}>{serverBusy ? 'Searching the server…' : 'Search the whole mailbox on the server too'}</button>}
            {serverHits?.error && serverHits.query === query.trim() && <p role="status" className="mailpane__none">The server could not be searched: {serverHits.error}</p>}
            {folder?.kind === 'inbox' && <ProbablySpam items={spamItems} {...(wb ? { readOnlyNote: 'Spam is only listed: nothing is moved' } : {})} onMoveAll={() => setSpamHidden(new Set([...spamHidden, ...spamItems.map((s) => s.threadId)]))} onNotSpam={(id) => setSpamKept(new Set([...spamKept, id]))} />}
            <div className="mailpane__body" ref={listBox}>
              {shown.length > 0
                ? <MessageList messages={shown} threaded={threaded} height={listHeight} activeId={openId} onOpen={setOpenId} />
                : <p className="mailpane__none">{query.trim() ? 'No message matches your search.' : `Nothing in ${folderTitle} in this sample.`}</p>}
            </div>
          </div>
        }
        reader={open ? <MailReader message={open} /> : <ReaderEmpty unread={unread} />}
        aielia={<AielaChat lines={lines} input={text} onInput={setText} onSend={(t) => void send(t)} busy={busy || !!running} suggestions={SUGGESTIONS} {...(tasks ? { tasks } : {})} {...(running ? { working: running } : {})} {...(running && progress ? { progress } : {})} subtitle={sample.live ? sample.live.label.replace(/\.$/, '') : 'Sample mailbox'} />}
      />
    </div>
  )
}
