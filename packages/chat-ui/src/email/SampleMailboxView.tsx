import { ExportMenu } from '../shared-ui/ExportMenu'
import { SampleNote } from '../shared-ui/SampleNote'
import { exportText, TEXT_CHOICES } from '../shared-ui/export-document'
import { mailDocument } from './mail-document'
import { useMailFile } from './MailFile'
import { useEffect, useMemo, useRef, useState } from 'react'
import { focusIsAdrift } from '../shared-ui/focus-keeper'
import type { MailTaskRequest } from '@buildaharness/runtime/mail'
import { TASK_DAYS, SendCoordinator, daysPhrase, dropCorrection, recordCorrection, resultOf, type TodoCorrection, type EmailAppEvent, type FilingMoveReport, type FilingUndoReport, type Folder, type MailboxEmailActions, type MovePlan, type TaskDays, type Message, type ScoredTodo, type SpamView } from '@buildaharness/aielia'
import type { SampleMailbox } from './sample-mode'
import { chatModeBox, type SpendMeter } from '@buildaharness/runtime'
import { ProposalCard, type ProposalState } from './ProposalCard'
import { EmailLayout } from './EmailLayout'
import { MessageList } from './MessageList'
import { MailReader } from './MailReader'
import { ReaderEmpty } from './ReaderEmpty'
import { CUT_SHORT, endRunning, markRunning, takeCutShort } from '../shared-ui/useChatColumn'
import { useAielaChat, type AielaChatLine, type TaskMenu } from './AielaChat'
import { TodoView } from './TodoView'
import { ProbablySpam } from './ProbablySpam'
import { NewSenders } from './NewSenders'
import { VoiceSettings } from './VoiceSettings'
import { localStorageSettings } from './email-settings-store'
import { FilingReview, type FilingMover } from './FilingReview'
import { CatchUpResult, DraftResult, RulesResult, SendersResult, SpamResult } from './WorkbenchResults'
import { FolderList, MailIcon } from './mail-ui'
import { applyTodoCorrections, DEFAULT_FOLLOW_UP_DAYS, FOLLOW_UP_DAYS, forwardDraft, unansweredMail, withFollowUps, loadVoiceProfile, renderWholeVoiceForPrompt, decideSender, forgetSender, readSenderDecisions, screenSenders, type ScreenedSender, type SenderDecision, type SenderKind, snoozeChoices, replyAllRecipients, replyRecipients, replySubject, type MailboxVerb, type MailProposal, type StagedMessage } from '@buildaharness/runtime/mail'
import { layoutNow } from './email-layout'
import { buildItems } from './message-list'
import { MailActionButtons, useMailActions } from './mail-actions'
import { ReplyComposer, type ComposerDraft } from './ReplyComposer'
import { ConfirmBar, SwipeRow } from './PhoneParts'
import { ReasonStrip } from './TodoView'
import { SummaryLine } from './SummaryLine'
import { useCommandPalette, type PaletteCommand } from '../shared-ui/CommandPalette'
import { plainTodoReason, readTodoCorrections } from '@buildaharness/runtime/mail'
import type { AppId } from '../app-switch'
import { canSend, sendToApp } from '../handoff'
import { clearOutgoingError, draftsOf, getKept, nextId, setKept, unfinishedElsewhere, useKept, useOutgoing } from './kept'
import { safeStorage } from '../shared-ui/safe-storage'
import { readDraft, writeDraft } from '../shared-ui/drafts'

/** What the drafting model is told for a follow-up; the draft is only put in the composer. */
const FOLLOW_UP_TOLD = 'My last message in this conversation got no answer. Write a short, polite follow-up to the people I wrote to.'
/** The follow-up text where no AI is connected. */
const FOLLOW_UP_PLAIN = 'Hello,\n\nI wrote to you about this a little while ago and wanted to check whether you have had a chance to look at it.\n\nThank you'

const SUGGESTIONS = ['Summarise my unread mail', 'What needs a reply this week?', 'Find the receipts']

/** Auto: the chat may propose a change, which runs only on Apply. Just answer: it proposes none. */
const CHAT_MODES = chatModeBox({ auto: 'Auto', answer: 'Just answer' }, { auto: 'A change you ask for is shown first. Nothing happens until you press Apply.', answer: 'Aielia only answers: it proposes no changes.' })
const MODE_KEY = 'aielia-email-chat-mode'
/** What a kept chat answer is drawn with: always the screen that is there now, never the one that asked. */
interface Drawn { open: (threadId: string) => void; mover?: FilingMover; allowRead?: React.ReactNode }
type ViewLine = AielaChatLine & { proposal?: MailProposal; draw?: (on: Drawn) => React.ReactNode }

/**
 * Brings a composer into view without losing the mail it answers: where the two nearly fit, the scroll stops with the mail's text still all in view;
 * a long mail is scrolled on to the composer, with the end of the mail above it.
 */
function showReply(at: HTMLElement): void {
  const pane = at.closest('.email__reader')
  const head = pane?.querySelector('.mail-reader__frame')
  if (!pane || !head) { at.scrollIntoView?.({ block: 'nearest' }); return }
  const box = pane.getBoundingClientRect()
  const need = at.getBoundingClientRect().bottom - box.bottom
  if (need <= 0) return
  const keep = Math.max(0, head.getBoundingClientRect().top - box.top)
  pane.scrollTop += need - keep < 120 ? Math.min(need, keep) : need
}

/**
 * After a change that took the pressed control off the screen, the keyboard is given to the first of `to` that is there, so it is not left on the
 * page. Nothing moves when it is still somewhere.
 */
function keepFocus(...to: string[]): void {
  setTimeout(() => {
    if (typeof document === 'undefined' || !focusIsAdrift()) return
    for (const where of [...to, '.email__list:not([hidden]) [role="listbox"]', '.email__list:not([hidden]) .mailpane']) {
      const all = document.querySelectorAll<HTMLElement>(where)
      const el = all[all.length - 1]
      if (el) { el.focus({ preventScroll: true }); return }
    }
  }, 0)
}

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
export function SampleMailboxView({ sample, onConnect, onAllowRead, appSwitch, spendNotice, spend, model, headerExtra }: { /** The host's own controls in the header, after the search. */ headerExtra?: React.ReactNode; sample: SampleMailbox; onConnect: () => void; /** Switches this account's read switch on: offered where the AI is refused because it is off. */ onAllowRead?: () => void; /** The way to the other screens (the desktop app, or the hosted pages that name them). */ appSwitch?: (target: AppId) => void; /** Why no further AI call can be made (the spending cap), or nothing. */ spendNotice?: () => string | undefined; /** The meter of the AI calls this screen makes. */ spend?: SpendMeter; /** The model the chat uses, picked in its header. */ model?: { value: string; suggestions: string[]; onChange: (model: string) => void } }): React.JSX.Element {
  // Everything typed, everything still running and every outcome not yet seen is kept per mailbox, outside this screen (kept.ts): the screen is drawn
  // again when the mailbox is read again, and taken away when another app is opened.
  const scope = `box:${sample.provider.account.id}`
  if (!sample.sample) setKept(scope, 'address', sample.provider.account.address, () => sample.provider.account.address)
  const [text, keepText] = useKept<string>(scope, 'ask', () => (sample.sample ? readDraft<string>('email:ask')?.value ?? '' : ''))
  const setText = (next: string | ((now: string) => string)): void => keepText((now) => {
    const value = typeof next === 'function' ? next(now) : next
    if (sample.sample) writeDraft('email:ask', value, '')
    return value
  })
  const [busy, setBusy] = useKept<boolean>(scope, 'busy', () => false)
  const [period, setPeriod] = useKept<TaskDays>(scope, 'period', () => 7 as TaskDays)
  const [lines, setLines] = useKept<ViewLine[]>(scope, 'lines', () => [])
  const [proposals, setProposals] = useKept<Record<number, ProposalState>>(scope, 'proposals', () => ({}))
  /** The stop handles of the job in progress, so Stop still reaches it from a screen drawn again. */
  const work = getKept(scope, 'work', (): { abort?: AbortController; stopJob?: () => void } => ({}))
  const [chatMode, setChatMode] = useState(() => (safeStorage.getItem(MODE_KEY) === 'answer' ? 'answer' : 'auto'))
  const changeMode = (v: string): void => { setChatMode(v); safeStorage.setItem(MODE_KEY, v) }
  const [openId, setOpenId] = useKept<string | undefined>(scope, 'open', () => undefined)
  const [query, setQuery] = useKept<string>(scope, 'query', () => '')
  const [threaded, setThreaded] = useKept<boolean>(scope, 'threaded', () => true)
  const [serverHits, setServerHits] = useKept<{ query: string; messages: Message[]; error?: string } | undefined>(scope, 'hits', () => undefined)
  const [serverBusy, setServerBusy] = useKept<boolean>(scope, 'searching', () => false)
  const [spamKept, setSpamKept] = useKept<ReadonlySet<string>>(scope, 'notSpam', () => new Set())
  // Live mailbox with a model: the capabilities, run on request. Everything goes through the app interface.
  const app = sample.app
  const canRun = useMemo(() => app.describe().actions.some((a) => a.name === 'catchUp'), [app])
  const [progress, setProgress] = useKept<{ label: string; done: number; total: number } | undefined>(scope, 'progress', () => undefined)
  const watch = (e: EmailAppEvent): void => { if (e.kind === 'count') setProgress({ label: e.label, done: e.done, total: e.total }) }
  /** One action, with its running count shown in the chat. */
  const run = <K extends keyof MailboxEmailActions & string>(name: K, input: unknown = {}) => {
    if (work.abort?.signal.aborted) return Promise.reject(new Error('Stopped.'))
    const job = app.start(name, input)
    job.subscribe(watch)
    work.stopJob = () => job.stop('soft')
    return resultOf(job)
  }
  const [running, setRunning] = useKept<string | undefined>(scope, 'running', () => undefined)
  const allowRead = sample.readOff && onAllowRead ? <button type="button" className="write__sample-add email__allow" onClick={onAllowRead}>Let Aielia read this mail</button> : undefined
  const [liveTodo, setLiveTodo] = useKept<ScoredTodo[] | undefined>(scope, 'todo', () => undefined)
  const [liveSpam, setLiveSpam] = useKept<SpamView | undefined>(scope, 'spam', () => undefined)
  const say = (text: string, draw?: ViewLine['draw'], cited?: AielaChatLine['cited'], proposal?: MailProposal): void => setLines((l) => [...l, { id: nextId(), from: 'aielia', text, ...(draw ? { draw } : {}), ...(cited?.length ? { cited } : {}), ...(proposal ? { proposal } : {}) }])
  const youSay = (text: string): void => setLines((l) => [...l, { id: nextId(), from: 'you', text }])
  // A refused call is counted as a failed one deep inside a task, so the reason is said here.
  // Not said again under a failure that already gave the same reason.
  // The chat here is not kept between pages (it can quote mail), so only the fact that something was running is.
  const marker = `email:${scope}`
  const idle = (): void => { if (!getKept(scope, 'busy', () => false) && !getKept(scope, 'running', () => undefined)) endRunning(marker) }
  useEffect(() => {
    if (getKept(scope, 'busy', () => false) || getKept(scope, 'running', () => undefined)) return
    if (takeCutShort(marker) !== undefined) say(CUT_SHORT)
  }, [scope]) // eslint-disable-line react-hooks/exhaustive-deps
  const sayIfCapped = (): void => { const why = spendNotice?.(); if (why && !getKept<ViewLine[]>(scope, 'lines', () => []).slice(-1).some((l) => l.text.includes(why))) say(`${why} Anything that needed the AI after that is missing.`) }
  const runWb = async (what: string, fn: () => Promise<void>): Promise<void> => {
    if (getKept(scope, 'running', () => undefined)) return
    setRunning(what)
    markRunning(marker)
    setProgress(undefined)
    const controller = new AbortController()
    work.abort = controller
    try { await fn(); if (controller.signal.aborted) say('Stopped. What is shown covers only what was done before that.') } catch (e) { say(controller.signal.aborted ? 'Stopped.' : `${what} failed: ${e instanceof Error ? e.message : String(e)}`) } finally { sayIfCapped(); work.abort = undefined; work.stopJob = undefined; setStopping(false); setRunning(undefined); setProgress(undefined); idle() }
  }
  const [notWaiting, setNotWaiting] = useKept<ReadonlySet<string>>(scope, 'notWaiting', () => new Set())
  const refreshTodo = async (): Promise<ScoredTodo[] | undefined> => { if (!canRun) return undefined; const t = await run('todo'); setLiveTodo(t.items); setNotWaiting(new Set(t.notWaiting)); return t.items }
  /** A choice of theirs that could not be stored holds only until the app closes. The invented mailbox starts over anyway. */
  const notKept = (): void => { if (!sample.sample) mail.say('This device would not store that choice (its storage is full or blocked). It holds until Aielia closes.') }
  // Corrections to To do are kept per mailbox, so they are still there after a restart.
  const correctionsKey = `aielia-email-todo:${sample.provider.account.id}`
  const [corrections, setCorrectionsState] = useState<TodoCorrection[]>(() => { try { return readTodoCorrections(localStorage.getItem(correctionsKey)) } catch { return [] } })
  const setCorrections = (next: (c: TodoCorrection[]) => TodoCorrection[]): void => setCorrectionsState((c) => {
    const out = next(c)
    try { localStorage.setItem(correctionsKey, JSON.stringify(out)) } catch { queueMicrotask(notKept) }
    return out
  })
  const [moved, setMoved] = useKept<number>(scope, 'moved', () => 0) // counts moves and undos, so the open folder is read again
  const mail = useMailActions(sample.actions, sample.folders, () => setMoved((n) => n + 1), !sample.sample, scope)
  // Every folder's mail, for what needs the whole picture: what nobody answered.
  const [allMail, setAllMail] = useState<Message[]>(sample.inbox)
  useEffect(() => {
    if (!sample.loadFolder) return undefined
    let alive = true
    void Promise.all(sample.folders.map((f) => sample.loadFolder!(f.id))).then((m) => { if (alive) setAllMail([...new Map(m.flat().map((x) => [x.id, x])).values()]) }, (e: unknown) => { if (alive) mail.say(`Your folders could not all be read: ${e instanceof Error ? e.message : String(e)}`) })
    return () => { alive = false }
  }, [sample, moved]) // eslint-disable-line react-hooks/exhaustive-deps
  const clock = (): string => sample.now ?? new Date().toISOString()
  const followKey = `aielia-email-followup:${sample.provider.account.id}`
  const [followDays, setFollowDaysState] = useState<number | 'off'>(() => {
    const v = safeStorage.getItem(followKey)
    return v === 'off' ? 'off' : FOLLOW_UP_DAYS.find((d) => String(d) === v) ?? DEFAULT_FOLLOW_UP_DAYS
  })
  const setFollowDays = (d: number | 'off'): void => { setFollowDaysState(d); safeStorage.setItem(followKey, String(d)) }
  const ownAddresses = useMemo(() => [...new Set([sample.provider.account.address, ...allMail.map((m) => sample.actions.providerFor(m.accountId)?.account.address ?? '')])].filter(Boolean), [sample, allMail])
  // New senders: the person's allow and block decisions are kept per mailbox.
  const screenKey = `aielia-email-senders:${sample.provider.account.id}`
  const [decisions, setDecisionsState] = useState<SenderDecision[]>(() => { try { return readSenderDecisions(localStorage.getItem(screenKey)) } catch { return [] } })
  const setDecisions = (next: (d: SenderDecision[]) => SenderDecision[]): void => setDecisionsState((d) => {
    const out = next(d)
    try { localStorage.setItem(screenKey, JSON.stringify(out)) } catch { queueMicrotask(notKept) }
    return out
  })
  const blockedSenders = useMemo(() => new Set(decisions.filter((d) => d.decision === 'block').map((d) => d.sender)), [decisions])
  const todoItems = useMemo(() => {
    const listed = liveTodo ?? sample.todo
    const all = followDays === 'off' ? listed : withFollowUps(listed, unansweredMail(allMail, { folders: sample.folders, ownAddresses, afterDays: followDays, now: clock() }), { now: clock(), notWaiting, corrections })
    const hidden = new Set(allMail.filter((m) => blockedSenders.has(m.from.address.toLowerCase())).map((m) => m.threadId))
    return applyTodoCorrections(all, corrections).filter((t) => !t.threadId || (!mail.gone.has(t.threadId) && !(t.kind === 'reply' && hidden.has(t.threadId))))
  }, [liveTodo, sample, corrections, mail.gone, followDays, allMail, ownAddresses, notWaiting, blockedSenders]) // eslint-disable-line react-hooks/exhaustive-deps
  // What Aielia suggests comes from the sender's kind as a task already judged it (the sample's from its own labels): nothing is asked here.
  const [judged, setJudged] = useKept<ReadonlyMap<string, { kind: SenderKind; reason: string }>>(scope, 'judged', () => new Map(sample.sample ? sample.spam.map((s) => [s.sender.toLowerCase(), { kind: 'suspicious' as const, reason: s.reason.replace(/^Sample mailbox: /, '') }]) : []))
  const readJudged = async (): Promise<void> => {
    if (!canRun) return
    const { records } = await run('senderRecords')
    setJudged((j) => new Map([...j, ...records.map((r) => [r.sender, { kind: r.kind, reason: r.reason }] as const)]))
  }
  const screened = useMemo(() => screenSenders(allMail.filter((m) => !mail.gone.has(m.threadId)), { folders: sample.folders, ownAddresses, decisions, records: judged, now: clock() }), [allMail, mail.gone, sample, ownAddresses, decisions, judged]) // eslint-disable-line react-hooks/exhaustive-deps
  const openTodo = todoItems.filter((t) => t.status === 'open')
  /** Who the item's conversation is with: two items with one subject are told apart by it. */
  const todoWith = (item: ScoredTodo): string | undefined => {
    const own = new Set(ownAddresses.map((a) => a.toLowerCase()))
    const thread = allMail.filter((m) => m.threadId === item.threadId).sort((a, b) => b.date.localeCompare(a.date))
    const theirs = thread.find((m) => !own.has(m.from.address.toLowerCase()))
    if (theirs && item.kind !== 'waiting') return `From ${theirs.from.name ?? theirs.from.address}`
    const to = thread[0]?.to.find((a) => !own.has(a.address.toLowerCase()))
    return to ? `To ${to.name ?? to.address}` : undefined
  }
  const spamItems = liveSpam ? liveSpam.rows.map((r) => ({ threadId: r.threadId, subject: r.subject, sender: r.sender, reason: r.reason })) : sample.spam.filter((s) => !spamKept.has(s.threadId) && !mail.gone.has(s.threadId))
  const inbox = sample.folders.find((f) => f.kind === 'inbox')
  const [folderId, setFolderId] = useKept<string | undefined>(scope, 'folder', () => inbox?.id)
  const folder = sample.folders.find((f) => f.id === folderId) ?? inbox
  const folders = useMemo(() => sample.folders.map((f) => ({ ...f, unreadCount: Math.max(0, f.unreadCount + (mail.unread[f.id] ?? 0)) })), [sample.folders, mail.unread])
  // Each folder's messages are read on demand, and again after a change. Until the first read the Inbox the mailbox came with is shown.
  const [loaded, setLoaded] = useState<{ folderId: string; messages: Message[] } | undefined>(() => (inbox ? { folderId: inbox.id, messages: sample.inbox } : undefined))
  useEffect(() => {
    if (!sample.loadFolder || !folder) return undefined
    let alive = true
    void sample.loadFolder(folder.id).then((m) => { if (alive) setLoaded({ folderId: folder.id, messages: m }) }, (e: unknown) => { if (alive) mail.say(`${folder.name} could not be read: ${e instanceof Error ? e.message : String(e)}`) })
    return () => { alive = false }
  }, [sample, folder?.id, moved]) // eslint-disable-line react-hooks/exhaustive-deps
  const inFolder = useMemo(() => (loaded && loaded.folderId === folder?.id ? loaded.messages : []), [loaded, folder?.id])
  const local = useMemo(() => inFolder.filter((m) => matches(m, query)), [inFolder, query])
  // Hits from the mail server for this very query, added after the local ones (nothing already shown is repeated).
  const extra = useMemo(() => (serverHits && serverHits.query === query.trim() ? serverHits.messages.filter((m) => !local.some((l) => l.id === m.id) && !mail.gone.has(m.threadId)) : []), [serverHits, query, local, mail.gone])
  const shown = useMemo(() => [...local, ...extra], [local, extra])
  const searchServer = async (): Promise<void> => {
    const q = query.trim()
    if (!q || getKept(scope, 'searching', () => false)) return
    setServerBusy(true)
    try {
      const r = await resultOf(app.start('search', { text: q }))
      setServerHits({ query: q, messages: r.messages, ...(r.error ? { error: r.error } : {}) })
    } catch (e) {
      setServerHits({ query: q, messages: [], error: e instanceof Error ? e.message : String(e) })
    } finally { setServerBusy(false) }
  }
  const open = shown.find((m) => m.id === openId) ?? inFolder.find((m) => m.id === openId)
  /** The messages the open one's row stands for: what Archive or Delete on it acts on. */
  const openRow = useMemo(() => {
    if (!open) return []
    const ids = buildItems(shown, threaded).find((i) => i.messageIds.includes(open.id))?.messageIds ?? [open.id]
    return [open, ...shown.filter((m) => m.id !== open.id && ids.includes(m.id))]
  }, [open, shown, threaded])
  const can = sample.actions.abilities((open ?? inFolder[0] ?? sample.inbox[0])?.accountId ?? '')
  const act = async (verb: MailboxVerb, on: readonly Message[]): Promise<void> => {
    const leaves = verb.type !== 'read' || !verb.read
    if (leaves && on.some((m) => m.id === openId)) setOpenId(undefined)
    setDecided(undefined)
    await mail.apply(verb, on)
    keepFocus()
  }
  // Opening a message marks it read, as every mail program does.
  useEffect(() => {
    if (!open || open.flags.read || !can.move) return
    void mail.apply({ type: 'read', read: true }, openRow.filter((m) => !m.flags.read), true)
  }, [open?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- what the chat proposes
  const applyProposal = async (lineId: number, p: MailProposal): Promise<void> => {
    setProposals((s) => ({ ...s, [lineId]: { status: 'applying' } }))
    if (p.verb.type !== 'read' && p.messages.some((m) => m.id === openId)) setOpenId(undefined)
    setDecided(undefined)
    // Why it failed is said on the card, where Apply was pressed.
    let why: string | undefined
    const action = await mail.apply(p.verb, p.messages, false, (text) => { why = text })
    setProposals((s) => ({ ...s, [lineId]: action ? { status: 'done', actionId: action.id, count: action.entries.length, threads: p.verb.type === 'read' ? [] : [...new Set(p.messages.map((m) => m.threadId))], ...(why ? { why } : {}) } : { status: 'nothing', ...(why ? { why } : {}) } }))
    undoActions.set(lineId, action)
    keepFocus('.achat__undo', 'textarea[aria-label="Ask Aielia"]')
  }
  const undoActions = getKept(scope, 'undoActions', () => new Map<number, Awaited<ReturnType<typeof mail.apply>>>())
  const chatLines = (on: Drawn): AielaChatLine[] => lines.map(({ draw, ...rest }) => {
    const l = { ...rest, ...(draw ? { node: draw(on) } : {}) }
    if (!l.proposal) return l
    const state = proposals[l.id]
    const p = l.proposal
    return {
      ...l,
      card: (
        <ProposalCard
          proposal={p} state={state} undone={state?.status === 'done' && mail.undone.has(state.actionId)}
          onApply={() => void applyProposal(l.id, p)}
          onCancel={() => setProposals((s) => ({ ...s, [l.id]: { status: 'cancelled' } }))}
          onUndo={() => { const action = undoActions.get(l.id); if (action && state?.status === 'done') void mail.takeBack({ action, threads: state.threads }).then(() => keepFocus('textarea[aria-label="Ask Aielia"]')) }}
        />
      ),
    }
  })

  // ---- writing
  type Composing = { key: string; accountId: string; messageId?: string; folderId?: string; draft: ComposerDraft; rev?: number }
  const [composing, setComposing] = useKept<Composing | undefined>(scope, 'composing', () => undefined)
  /** The reply last typed in under each message, so it is there again when the message is opened again. Closing it takes it off. */
  const resumable = getKept(scope, 'resumable', () => new Map<string, Composing>())
  const kept = draftsOf<ComposerDraft>(scope)
  /** Every draft by key, as it was opened, so a message that failed to send can be opened again. */
  const begun = getKept(scope, 'begun', () => new Map<string, Composing>())
  const [sent, setSent] = useKept<string | undefined>(scope, 'sent', () => undefined)
  const [, setClosed] = useKept<number>(scope, 'closed', () => 0) // closing a resumed reply changes no other state, so this draws the screen again
  const senders = useRef(new Map<string, SendCoordinator>())
  const accountId = (open ?? inFolder[0] ?? sample.inbox[0])?.accountId ?? sample.provider.account.id
  // Set when the person asked to write: the composer then takes the keyboard (never when a kept reply only comes back into view).
  const focusReply = useRef(false)
  const [asked, setAsked] = useState(0)
  const closeWriting = useRef<() => void>()
  const startMessage = (key: string, account: string, draft: ComposerDraft, messageId?: string): void => {
    setSent(undefined)
    // Undo of a discard would write over what is now started under the same key.
    setDecided((d) => (d?.kind === 'discard' && d.composing.key === key ? undefined : d))
    focusReply.current = true
    setAsked((n) => n + 1)
    const next: Composing = { key, accountId: account, draft: kept.get(key) ?? draft, ...(messageId ? { messageId, folderId: allMail.find((m) => m.id === messageId)?.folderIds[0] ?? folder?.id } : {}) }
    begun.set(key, next)
    setComposing(next)
  }
  const reply = (m: Message): void => {
    const own = sample.actions.providerFor(m.accountId)?.account.address ?? ''
    startMessage(`reply:${m.id}`, m.accountId, { threadId: m.threadId, to: replyRecipients({ address: own }, [m]), subject: replySubject(m.subject), body: '' }, m.id)
  }
  const ownAddress = (m: Message): string => sample.actions.providerFor(m.accountId)?.account.address ?? ''
  /** Everyone a reply to all would reach, or nothing when it would reach the same one person as Reply. */
  const everyone = (m: Message): { to: Message['to']; cc: Message['cc'] } | undefined => {
    const all = replyAllRecipients({ address: ownAddress(m) }, m)
    return all.to.length + all.cc.length > 1 ? all : undefined
  }
  const replyAll = (m: Message): void => {
    const all = everyone(m)
    if (!all) { reply(m); return }
    startMessage(`replyall:${m.id}`, m.accountId, { threadId: m.threadId, to: all.to, cc: all.cc.map((a) => a.address).join(', '), subject: replySubject(m.subject), body: '' }, m.id)
  }
  const forward = (m: Message): void => startMessage(`forward:${m.id}`, m.accountId, { forwarding: true, to: [], ...forwardDraft(m) }, m.id)
  const write = (): void => { setOpenId(undefined); startMessage(`new:${accountId}`, accountId, { to: [], subject: '', body: '' }) }
  const composer = (): React.JSX.Element | null => {
    const at = composing && composing.messageId === open?.id ? composing : open ? resumable.get(open.id) : undefined
    if (!at) return null
    const provider = sample.actions.providerFor(at.accountId)
    if (!provider) return null
    const may = sample.actions.abilities(at.accountId)
    if (!may.send && !may.saveDraft) return null
    let coordinator = senders.current.get(at.accountId)
    if (!coordinator) { coordinator = new SendCoordinator(provider); senders.current.set(at.accountId, coordinator) }
    const forget = (): void => { if (at.messageId) resumable.delete(at.messageId) }
    // Only this draft is put away: by now the person may be writing another.
    const done = (text: string): void => { kept.delete(at.key); begun.delete(at.key); forget(); setComposing((c) => (c?.key === at.key ? undefined : c)); setSent(text); setMoved((n) => n + 1) }
    const close = (): void => { forget(); setComposing(undefined); setClosed((n) => n + 1) }
    closeWriting.current = close
    // Unlike Close, the text goes too. It is held by the Undo bar until the next change takes the bar.
    const discard = (): void => {
      const draft = kept.get(at.key) ?? at.draft
      kept.delete(at.key)
      begun.delete(at.key)
      clearOutgoingError(scope, at.key)
      close()
      setSent(undefined)
      setDecided({ kind: 'discard', composing: { ...at, draft, rev: (at.rev ?? 0) + 1 }, text: 'Message discarded.', ...(mail.undo ? { over: mail.undo.action.id } : {}) })
      keepFocus('.phone-confirm button')
    }
    const attached = at.draft.forwarding && !!open?.attachments.length
    const where = sample.sample
      ? 'Sample mailbox: nothing is really sent. The message only appears in the sample’s Sent folder.'
      : may.send ? undefined
        : provider.account.provider === 'apple_mail' ? 'Aielia does not send from your mail program. Save it, then send it from Drafts there.'
          : 'Sending is switched off for this account (Email settings).'
    const note = [attached ? 'Attachments are not forwarded.' : '', where ?? ''].filter(Boolean).join(' ') || undefined
    return (
      <ReplyComposer
        key={`${at.key}:${at.rev ?? 0}`} keptAt={{ scope, key: at.key }} initial={kept.get(at.key) ?? at.draft} {...(note ? { note } : {})}
        {...(may.send ? { coordinator } : { onSaveDraft: async (m: StagedMessage) => { await provider.createDraft({ ...(m.threadId ? { threadId: m.threadId } : {}), to: m.to, ...(m.cc.length ? { cc: m.cc } : {}), ...(m.bcc.length ? { bcc: m.bcc } : {}), subject: m.subject, textBody: m.textBody }); done('Saved to Drafts.') } })}
        onChange={(d) => { kept.set(at.key, d); begun.set(at.key, at); if (at.messageId) resumable.set(at.messageId, at) }}
        onSent={(r) => {
          // It has gone: the draft goes at once, whether or not the note of it can be kept.
          done(sample.sample ? 'Sample mailbox: nothing was really sent.' : 'Sent.')
          void Promise.resolve(sample.actions.remember(at.accountId, r.messageId)).catch(() => undefined)
          keepFocus()
        }}
        onClose={() => { close(); keepFocus() }}
        onDiscard={discard}
      />
    )
  }
  /** Opens what was sent and puts a follow-up under it for the person to change and review. Nothing is sent here. */
  const followUp = (item: ScoredTodo): void => {
    const m = allMail.find((x) => x.threadId === item.threadId && x.date === item.sentAt)
    if (!m) return
    setFolderId(m.folderIds[0])
    setOpenId(m.id)
    const own = ownAddress(m).toLowerCase()
    const others = (list: Message['to']): Message['to'] => list.filter((a) => a.address.toLowerCase() !== own)
    const base = { threadId: m.threadId, to: others(m.to), cc: others(m.cc).map((a) => a.address).join(', '), subject: replySubject(m.subject) }
    const key = `followup:${m.id}`
    const put = (body: string): void => {
      if (kept.get(key)?.body.trim() && body !== FOLLOW_UP_PLAIN) say(`Your follow-up already has text, so it was left as it is. A new draft:\n\n${body}`)
      startMessage(key, m.accountId, { ...base, body }, m.id)
    }
    if (!canRun || running) { put(FOLLOW_UP_PLAIN); return }
    void runWb('drafting a follow-up', async () => {
      const r = await run('draft', { threadId: m.threadId, told: FOLLOW_UP_TOLD, ...(await voiceFor(sample.provider.account.id)) })
      if (r.ok) put(r.draft.body)
      else { say(`No draft: ${r.reason} A plain follow-up is in the reply instead.`); put(FOLLOW_UP_PLAIN) }
    })
  }
  /**
   * The person's last decision that is not (only) a mail change, so the one Undo bar can take it back. It is data, not a closure, so it still works
   * on a screen drawn again. `over` is the mail change the bar offered when the decision was made: the decision is newer, so it is offered instead.
   */
  type Decided =
    | { kind: 'sender'; sender: string; text: string; action?: Awaited<ReturnType<typeof mail.apply>>; threads: string[] }
    | { kind: 'notSpam'; threadId: string; text: string; over?: string }
    | { kind: 'noReply'; threadId: string; itemId: string; previous: TodoCorrection[]; text: string; over?: string }
    | { kind: 'discard'; composing: Composing; text: string; over?: string }
  const [decided, setDecided] = useKept<Decided | undefined>(scope, 'decided', () => undefined)
  const notSpam = (threadId: string): void => {
    const subject = spamItems.find((s) => s.threadId === threadId)?.subject || '(no subject)'
    setSpamKept((k) => new Set([...k, threadId]))
    setDecided({ kind: 'notSpam', threadId, text: `Marked “${subject}” as not spam.`, ...(mail.undo ? { over: mail.undo.action.id } : {}) })
    keepFocus()
  }
  const noReply = (item: ScoredTodo): void => {
    const threadId = item.threadId
    if (!threadId) return
    // An earlier answer for this conversation (before a later message of theirs or yours) is replaced, and put back by Undo.
    const previous = corrections.filter((c) => c.threadId === threadId && c.kind === 'no_reply_needed')
    setCorrections((c) => recordCorrection(c, { threadId, kind: 'no_reply_needed', at: clock() }))
    setDecided({ kind: 'noReply', threadId, itemId: item.id, previous, text: `No reply needed: “${item.title}” is off your To do list.`, ...(mail.undo ? { over: mail.undo.action.id } : {}) })
  }
  const allowSender = (s: ScreenedSender): void => { setDecisions((d) => decideSender(d, s.sender, 'allow', clock())); setDecided({ kind: 'sender', sender: s.sender, text: `Allowed ${s.sender}.`, threads: [] }); keepFocus('.new-senders > summary') }
  /** The person's own press: the block is kept, and where the mailbox allows it their inbox mail goes to Junk. */
  const blockSender = async (s: ScreenedSender): Promise<void> => {
    setDecisions((d) => decideSender(d, s.sender, 'block', clock()))
    if (s.messages.some((m) => m.id === openId)) setOpenId(undefined)
    const action = can.move && has('junk') ? await mail.apply({ type: 'junk' }, s.messages) : undefined
    setDecided({ kind: 'sender', sender: s.sender, text: `Blocked ${s.sender}${action ? ' and moved their mail to Junk' : ''}.`, ...(action ? { action } : {}), threads: [...new Set(s.messages.map((m) => m.threadId))] })
    keepFocus('.new-senders > summary')
  }
  const undoDecision = (): void => {
    if (!decided) return
    if (decided.kind === 'notSpam') setSpamKept((k) => new Set([...k].filter((t) => t !== decided.threadId)))
    else if (decided.kind === 'discard') {
      const at = decided.composing
      kept.set(at.key, at.draft)
      begun.set(at.key, at)
      reopen(at.key)
    }
    else if (decided.kind === 'noReply') setCorrections((c) => [...c.filter((x) => x.threadId !== decided.threadId || x.kind !== 'no_reply_needed'), ...decided.previous])
    else {
      setDecisions((d) => forgetSender(d, decided.sender))
      if (decided.action) void mail.takeBack({ action: decided.action, threads: decided.threads })
    }
    setDecided(undefined)
  }
  /** A block taken back: the bar no longer says it stands. */
  const unblock = (sender: string): void => {
    setDecisions((d) => forgetSender(d, sender))
    if (decided?.kind === 'sender' && decided.sender === sender) setDecided(undefined)
    keepFocus('.new-senders > summary')
  }
  /** One bar offers the way back: a sender decision's own undo also takes the decision back, not only the move. */
  const decidedShown = !!decided && (!mail.undo || mail.undo.action.id === (decided.kind === 'sender' ? decided.action?.id : decided.over))
  const undoBar = decided && decidedShown
    ? { text: decided.text, run: undoDecision }
    : mail.undo ? { text: mail.undo.text, run: () => void mail.undoLast() } : undefined
  // A message brought back takes the keyboard itself.
  const pressUndo = (): void => { const back = decidedShown && decided?.kind === 'discard'; undoBar?.run(); if (!back) keepFocus() }
  /** The person's writing style as it is kept now, for the drafting model. */
  const voiceFor = async (account: string): Promise<{ voice?: string }> => {
    const voice = renderWholeVoiceForPrompt(await loadVoiceProfile(localStorageSettings(), account))
    return voice ? { voice } : {}
  }
  // A reply or follow-up that opens under a long message is brought into view.
  const writingAt = useRef<HTMLDivElement>(null)
  const writing = composer()
  // It can open a moment after it was asked for (its folder is still being read), so this follows it appearing too.
  const writingShown = !!writing
  useEffect(() => {
    if (!writingShown) return undefined
    const show = (): void => {
      if (!writingAt.current) return
      showReply(writingAt.current)
      // On a narrow screen the mail pane comes back a moment later, so this is tried again until the box takes it.
      const box = focusReply.current ? writingAt.current.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-autofocus]') : null
      box?.focus({ preventScroll: true })
      if (!box || document.activeElement !== box) return
      focusReply.current = false
      // After what is already written: a follow-up's text is typed on, not in front of its greeting. A forwarded mail is written above.
      if (box instanceof HTMLTextAreaElement && !box.value.startsWith('\n')) box.setSelectionRange(box.value.length, box.value.length)
    }
    show()
    // The message above it takes its height a moment later, which would push the reply out of sight again.
    const again = setTimeout(() => { show(); focusReply.current = false }, 400)
    return () => clearTimeout(again)
  }, [composing?.key, composing?.rev, writingShown, asked])
  const [layout, setLayout] = useState(() => layoutNow())
  const phone = layout === 'phone'
  useEffect(() => {
    const on = (): void => setLayout(layoutNow())
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  const byId = (ids: readonly string[]): Message[] => shown.filter((m) => ids.includes(m.id))
  const spamOfOpen = open ? spamItems.find((s) => s.threadId === open.threadId) : undefined

  // ---- the open message as the chat's "this"
  const [leftOut, setLeftOut] = useKept<string | undefined>(scope, 'leftOut', () => undefined)
  const about = open && leftOut !== open.id ? open : undefined
  const [stopping, setStopping] = useKept<boolean>(scope, 'stopping', () => false)
  const stop = (): void => { setStopping(true); work.abort?.abort(); work.stopJob?.() }
  const unread = inFolder.filter((m) => !m.flags.read).length
  const [listBox, listHeight] = useHeight(480)

  const send = async (override?: string): Promise<void> => {
    const t = (override ?? text).trim()
    if (!t) return
    // One job at a time, so that Stop reaches it. The command list can ask while something runs: the words go into the box, to send afterwards.
    if (getKept(scope, 'busy', () => false) || getKept(scope, 'running', () => undefined)) {
      if (override !== undefined) setText((typed) => typed || t)
      return
    }
    // A chip sends its own words: what is typed in the box stays.
    if (override === undefined) setText('')
    setBusy(true)
    markRunning(marker)
    const mine: AielaChatLine = { id: nextId(), from: 'you', text: t }
    const since = getKept(scope, 'historyFrom', () => 0)
    const history = lines.filter((l) => l.id > since).map((l) => ({ from: l.from, text: l.text }))
    setLines((l) => [...l, mine])
    let asked: MailTaskRequest | undefined
    const controller = new AbortController()
    work.abort = controller
    try {
      const r = await sample.ask(t, { history, signal: controller.signal, ...(canRun ? { tasks: true } : {}), abilities: sample.actions.abilities((open ?? inFolder[0] ?? sample.inbox[0])?.accountId ?? ''), ...(chatMode === 'answer' ? { propose: false } : {}), ...(about ? { open: { messageId: about.id, threadId: about.threadId } } : {}) })
      if (controller.signal.aborted) say('Stopped.')
      else if (r.task) asked = r.task
      else say(r.reply, allowRead ? (on) => <><p>{r.reply}</p>{on.allowRead}</> : undefined, r.cited, r.proposal)
    } catch (e) {
      say(controller.signal.aborted ? 'Stopped.' : `That could not be answered: ${e instanceof Error ? e.message : String(e)}`)
    } finally { work.abort = undefined; setStopping(false); setBusy(false); idle() }
    // The same function as the menu item, with the same result screen.
    if (asked) runTask(asked.name, asked)
  }

  const openThread = (tid: string): void => {
    setSent(undefined)
    if (canRun) { void resultOf(app.start('locate', { threadId: tid })).then((at) => { if (at) { setFolderId(at.folderId); setOpenId(at.messageId) } }, (e: unknown) => mail.say(`That conversation could not be opened: ${e instanceof Error ? e.message : String(e)}`)); return }
    setFolderId(inbox?.id)
    setOpenId(sample.inbox.find((m) => m.threadId === tid)?.id)
  }
  const canMove = canRun && (sample.canMove?.() ?? false)
  const mover = canMove
    ? {
        // The click on the review screen is the person's approval: the move is put up, then resolved with what was put up.
        move: async (plan: MovePlan): Promise<FilingMoveReport> => {
          const decision = await resultOf(app.start('moveFiled', plan))
          const r = (await resultOf(app.resolve(decision.id, { choice: 'approve', fingerprint: decision.fingerprint }))) as FilingMoveReport
          setMoved((n) => n + 1)
          return r
        },
        undo: async (actionIds: readonly string[]): Promise<FilingUndoReport> => { const r = await resultOf(app.start('undoMoves', { actionIds })); setMoved((n) => n + 1); return r },
      }
    : undefined
  const [lastTask, setLastTask] = useKept<string | undefined>(scope, 'lastTask', () => undefined)
  /** `typed`: the task was asked for in words, which are already on screen, possibly with the period named. */
  const runTask = (value: string, typed?: { days?: TaskDays }): void => {
    // A pick is never dropped without a word.
    if (!canRun) { say('That was not started: there is no model to run it with here. Connect one in Chat’s Settings.'); return }
    const doing = getKept<string | undefined>(scope, 'running', () => undefined)
    if (doing || getKept(scope, 'busy', () => false)) { say(`That was not started: Aielia is still ${doing ? `working on ${doing}` : 'answering'}. Stop it, or wait until it is done.`); return }
    if (value === 'draft' && !open) { say('That was not started: open the message to reply to first.'); return }
    setLastTask(value)
    const kind = value
    const asked = typed?.days ?? period
    const downloaded = sample.windowDays
    // The mailbox holds only what was downloaded. A longer period would silently cover less than it says, so say so and use what is there.
    const days = (downloaded !== undefined && asked > downloaded ? [...TASK_DAYS].reverse().find((d) => d <= downloaded) ?? 1 : asked) as TaskDays
    const cut = days !== asked && ['catchup', 'senders', 'filing', 'spam', 'todo'].includes(kind ?? '')
    const task = (what: string, ask: string, fn: () => Promise<void>): void => {
      if (!typed) youSay(ask)
      if (cut) say(`Only the last ${daysPhrase(downloaded!)} of this mailbox are downloaded, so this covers the last ${daysPhrase(days)}. To look further back, connect the account again with a longer "Read the last" period. That downloads more mail.`)
      void runWb(what, fn)
    }
    if (kind === 'catchup') task('catch-up', `What needs a response? (last ${daysPhrase(days)})`, async () => { const v = await run('catchUp', { window: days }); say(v.note ?? v.summary.join(' '), (on) => <CatchUpResult view={v} onOpen={on.open} />); await refreshTodo() })
    else if (kind === 'senders') task('sorting senders', `Sort my senders by kind (last ${daysPhrase(days)})`, async () => { const v = await run('senders', { days }); await readJudged(); say(v.note ?? `${v.total} ${v.total === 1 ? 'sender' : 'senders'} sorted.`, () => <SendersResult view={v} />) })
    else if (kind === 'filing') task('filing suggestions', `Where should my informative mail go? (last ${daysPhrase(days)})`, async () => { const v = await run('filing', { days }); say(v.note ?? (v.informative === 0 ? 'No informative mail to file in this period.' : `${v.informative - v.undecided} of ${v.informative} informative threads have a suggested folder (${v.threads} conversations looked at).`), (on) => <FilingReview view={v} onOpen={on.open} {...(on.mover ? { mover: on.mover } : {})} />) })
    else if (kind === 'spam') task('spam check', `Spam check (last ${daysPhrase(days)})`, async () => { const v = await run('spam', { days }); setLiveSpam(v); await readJudged(); say(v.note ?? `${v.rows.length} probably spam of ${v.threads} ${v.threads === 1 ? 'thread' : 'threads'}.`, () => <SpamResult view={v} />); await refreshTodo() })
    else if (kind === 'rules') task('rule proposals', 'Propose rules from how my mail is filed', async () => { const v = await run('rules'); say(`${v.proposals.length} rule proposals. Nothing is moved until you ask to file.`, () => <RulesResult view={v} keeper={{ use: (id) => resultOf(app.start('useRule', { id })), remove: (id) => resultOf(app.start('removeRule', { id })) }} />); await refreshTodo() })
    else if (kind === 'todo') task('to do', `Update my To do list (last ${daysPhrase(days)})`, async () => {
      // The list is built from reviewed mail, so what was not reviewed yet is reviewed first (what was is not read again).
      const review = await run('catchUp', { window: days })
      const t = await refreshTodo()
      say(review.note ?? `To do updated: ${(t ?? []).filter((x) => x.status === 'open').length} open.${review.failedCalls ? ' Some mail could not be reviewed (the AI gave no usable answer), so the list may be missing things. Run it again.' : ''}`)
    })
    else if (kind === 'draft' && open) {
      const target = open
      task('drafting a reply', `Draft a reply to “${target.subject || '(no subject)'}”`, async () => {
        const r = await run('draft', { threadId: target.threadId, ...(await voiceFor(sample.provider.account.id)) })
        say(r.ok ? r.draft.body : `No draft: ${r.reason}`, () => <DraftResult subject={target.subject} {...(r.ok ? { draft: r.draft } : { refused: r.reason })} />)
        // The draft opens under the message, where it can be changed and then reviewed.
        if (!r.ok) return
        const key = `reply:${target.id}`
        if (kept.get(key)?.body.trim()) { say('Your reply already has text, so it was left as it is. The draft is above.'); return }
        kept.delete(key)
        // The keyboard is left where the person has it; only from nowhere does the draft take it.
        if (document.activeElement === document.body) { focusReply.current = true; setAsked((n) => n + 1) }
        setComposing((c) => ({ key, accountId: target.accountId, messageId: target.id, folderId: target.folderIds[0], draft: r.draft, rev: (c?.rev ?? 0) + 1 }))
      })
    }
  }
  const tasks: TaskMenu | undefined = canRun
    ? {
        onPick: runTask,
        ...(lastTask ? { chosen: lastTask } : {}),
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

  const tasksOff = tasks || !sample.live ? undefined
    : allowRead ? { why: 'To use it, press “Let Aielia read this mail” above.' }
    : { why: 'To use it, connect a model in Chat’s Settings, then come back to Email.', ...(appSwitch ? { action: <button type="button" className="write__sample-add" onClick={() => appSwitch('chat')}>Open Chat</button> } : {}) }

  const folderTitle = folder?.name ?? 'Inbox'
  const summaries = useRef(new Map<string, string>())

  // ---- shortcuts: one table for the single keys, the "?" list and the palette. Only what this account and screen can do is in it.
  const searchBox = useRef<HTMLInputElement>(null)
  const step = (by: 1 | -1): void => {
    const items = buildItems(shown, threaded)
    const here = items.findIndex((i) => !!openId && i.messageIds.includes(openId))
    const next = items[here < 0 ? 0 : Math.min(items.length - 1, Math.max(0, here + by))]
    if (next) { setSent(undefined); setOpenId(next.id) }
  }
  /** Another folder: what failed in the last one is not said over it. */
  const goFolder = (id: string): void => { mail.say(undefined); setSent(undefined); setFolderId(id) }
  const has = (kind: Folder['kind']): boolean => folder?.kind !== kind && folders.some((f) => f.kind === kind)
  const writes = can.send || can.saveDraft
  const canSnooze = has('archive') && folder?.kind !== 'trash' && folder?.kind !== 'junk'
  const commands: PaletteCommand[] = [
    { id: 'next', label: 'Next message', key: 'j', run: () => step(1) },
    { id: 'previous', label: 'Previous message', key: 'k', run: () => step(-1) },
    ...(open && writes ? [
      { id: 'reply', label: 'Reply', key: 'r', run: () => reply(open) },
      ...(everyone(open) ? [{ id: 'reply-all', label: 'Reply all', key: 'a', run: () => replyAll(open) }] : []),
      { id: 'forward', label: 'Forward', key: 'f', run: () => forward(open) },
    ] : []),
    ...(open && can.move ? [
      ...(has('archive') ? [{ id: 'archive', label: 'Archive', key: 'e', run: () => void act({ type: 'archive' }, openRow) }] : []),
      ...(canSnooze
        ? snoozeChoices(new Date()).map((c, i) => ({ id: `snooze-${i}`, label: `Snooze: ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}`, ...(i === 1 ? { key: 'h' } : {}), run: () => void act({ type: 'snooze', until: snoozeChoices(new Date())[i]!.until }, openRow) }))
        : []),
      ...(can.trash && has('trash') ? [{ id: 'delete', label: 'Delete (moves to Trash)', key: '#', run: () => void act({ type: 'trash' }, openRow) }] : []),
      { id: 'unread', label: 'Mark unread', key: 'u', run: () => void act({ type: 'read', read: false }, openRow) },
    ] : []),
    ...(undoBar ? [{ id: 'undo', label: 'Undo the last change', key: 'z', run: undoBar.run }] : []),
    // Escape steps out one level: the reply first (what was written is kept), then the message.
    ...(writing ? [{ id: 'close-reply', label: 'Close what is being written', key: 'Escape', run: () => { closeWriting.current?.(); keepFocus() } }]
      : open ? [{ id: 'back', label: 'Close the message', key: 'Escape', run: () => { setOpenId(undefined); setComposing(undefined); keepFocus() } }] : []),
    ...(writes ? [{ id: 'write', label: 'Write a message', key: 'c', run: write }] : []),
    { id: 'search', label: 'Search mail', key: '/', run: () => searchBox.current?.focus() },
    ...folders.map((f) => ({ id: `folder-${f.id}`, label: `Go to ${f.name}`, run: () => { setOpenId(undefined); goFolder(f.id) } })),
  ]
  // A change the chat applied has its Undo there, so the list's bar would offer the same thing twice: beside the mail (tablet, desktop) it is
  // left out, and on a phone it goes while the chat is over the mail (`mail-done__twin`).
  const inChat = !decidedShown && !!mail.undo && Object.values(proposals).some((s) => s.status === 'done' && s.actionId === mail.undo!.action.id)
  // A discarded reply's Undo stands under the mail it answered: on a narrow screen the list is not there to show it.
  const discardedOverMail = !!open && decidedShown && decided?.kind === 'discard'
  const listUndo = (inChat && !phone) || discardedOverMail ? undefined : undoBar
  // What is going out, or did not, is said under the header wherever the person is, unless its own composer is on the screen saying it.
  const outgoing = useOutgoing()
  const shownKey = writing ? (composing && composing.messageId === open?.id ? composing.key : open ? resumable.get(open.id)?.key : undefined) : undefined
  const reopen = (key: string): void => {
    const at = begun.get(key)
    if (!at) return
    setQuery('')
    // "Open message" asks to go on writing: the composer takes the keyboard.
    focusReply.current = true
    setAsked((n) => n + 1)
    if (at.folderId) setFolderId(at.folderId)
    setOpenId(at.messageId)
    if (at.messageId) resumable.set(at.messageId, at)
    setComposing({ ...at, draft: kept.get(key) ?? at.draft })
  }
  const notices = [...outgoing.values()].filter((o) => (o.busy || o.report) && !(o.scope === scope && o.key === shownKey))
  const elsewhere = unfinishedElsewhere(scope)
  const outbox = (notices.length > 0 || elsewhere.length > 0) && (
    <div className="mail-outbox">
      {notices.map((o) => {
        const name = `“${o.subject || '(no subject)'}” to ${o.to}`
        if (o.busy) return <p key={`${o.scope}:${o.key}`} role="status">{o.how === 'save' ? 'Saving' : 'Sending'} {name}…</p>
        const from = getKept<string | undefined>(o.scope, 'address', () => undefined)
        return (
          <p key={`${o.scope}:${o.key}`} role="alert" className="mail-done__problem">
            {name} {o.how === 'save' ? 'was not saved to Drafts' : o.maybeSent ? 'may not have been sent' : 'was not sent'}: {o.error}{' '}
            {o.scope === scope
              ? <button type="button" onClick={() => reopen(o.key)}>Open message</button>
              : <span>It is kept: open {from ?? 'that mailbox'} again to see it.</span>}{' '}
            <button type="button" onClick={() => clearOutgoingError(o.scope, o.key)}>Dismiss</button>
          </p>
        )
      })}
      {elsewhere.map((a) => <p key={a} role="status">An unfinished message in {a} is kept. Open that account to continue it.</p>)}
    </div>
  )
  const mailFile = useMailFile()
  const palette = useCommandPalette(commands, { fallback: { label: (t) => `Ask Aielia: ${t}`, run: (t) => void send(t) } })
  const chat = useAielaChat({ ...(model && sample.live ? { model } : {}), ...(spend && sample.live ? { spend } : {}), onOpenCited: openThread, ...(can.move ? { mode: { ...CHAT_MODES, value: chatMode, onChange: changeMode } } : {}), lines: chatLines({ open: openThread, ...(mover ? { mover } : {}), ...(allowRead ? { allowRead } : {}) }), input: text, onInput: setText, onSend: (t) => void send(t), busy: busy || !!running, onStop: stop, stopping, ...(about ? { about: { label: about.subject || '(no subject)', onRemove: () => setLeftOut(about.id) } } : {}), suggestions: SUGGESTIONS, ...(tasks ? { tasks } : {}), ...(tasksOff ? { tasksOff } : {}), ...(running ? { working: running } : {}), ...(running && progress ? { progress } : {}), subtitle: sample.live ? sample.live.label.replace(/\.$/, '') : 'Sample mailbox' })
  return (
    <>
      {mailFile.sheet}
      <EmailLayout
        {...(appSwitch ? { appSwitch } : {})}
        actions={
          <>
            <label className="email-search">
              <MailIcon name="search" size={16} />
              <input ref={searchBox} type="search" aria-label="Search mail" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            {mailFile.button}
            {headerExtra}
          </>
        }
        readerOpen={!!open || !!writing}
        showMail={openId ?? query.trim()}
        search={query}
        todoCount={openTodo.length}
        todo={
          <TodoView
            items={openTodo}
            who={todoWith}
            onOpenThread={openThread}
            onTask={appSwitch && canSend('email', 'plan') ? (item) => sendToApp('plan', { action: 'new_task', title: item.title, notes: `From the Email to-do list. ${plainTodoReason(item.reason)}` }, appSwitch) : undefined}
            onMove={(item, group) => setCorrections((c) => dropCorrection(c, item, group, new Date().toISOString()))}
            followDays={followDays}
            onFollowDays={setFollowDays}
            onFollowUp={followUp}
            onNoReply={noReply}
            {...(decidedShown && decided?.kind === 'noReply' ? { last: { text: decided.text, itemId: decided.itemId, onUndo: undoDecision } } : {})}
            onNotUrgent={(item) => { if (item.threadId) setCorrections((c) => recordCorrection(c.filter((x) => x.threadId !== item.threadId), { threadId: item.threadId!, kind: 'not_urgent', at: new Date().toISOString() })) }}
          />
        }
        onBack={() => { setOpenId(undefined); setComposing(undefined) }}
        banner={<>
          {sample.live ? (
            <div className="write__sample" role="note">
              <span className="write__sample-text"><strong>{sample.live.label}</strong> {can.move ? `Aielia moves mail only when you confirm it, and you can undo. ${can.send ? 'Nothing is sent until you approve it.' : 'Nothing is sent from here.'}${can.trash ? ' Deleted mail goes to Trash.' : ' Nothing is deleted.'}` : 'Read-only: nothing is sent or changed.'}{sample.readOff ? ' The AI has not read this mail and will not until you allow it.' : ''}</span>
              {allowRead}
              <button type="button" className="write__sample-add" onClick={onConnect}>Connect another way</button>
            </div>
          ) : (
          <SampleNote long="These messages are invented and nothing is really sent." short="Invented mail."
            action={<button type="button" className="write__sample-add" onClick={onConnect}>Connect</button>} />
          )}
          {outbox}
        </>}
        folders={<FolderList folders={folders} activeId={folder?.id} onSelect={goFolder} />}
        list={
          <div className="mailpane">
            <div className="mailpane__head">
              <h2>{folderTitle}</h2>
              <span className="mailpane__meta">{query.trim() ? `${shown.length} found${extra.length ? ` (${extra.length} from the server)` : ''}` : unread > 0 ? `${unread} unread` : `${inFolder.length} message${inFolder.length === 1 ? '' : 's'}`}</span>
              <button type="button" className="email__iconbtn mailpane__threads" aria-pressed={threaded} aria-label="Group into conversations" title={threaded ? 'Showing conversations: click for single messages' : 'Showing single messages: click to group into conversations'} onClick={() => setThreaded((v) => !v)}>
                <MailIcon name="threads" size={16} />
              </button>
              {(can.send || can.saveDraft) && <button type="button" className="email__iconbtn mailpane__write" aria-label="Write a message" title="Write a message" onClick={write}><MailIcon name="write" size={16} /></button>}
            </div>
            {query.trim() && (sample.live?.serverSearch ?? true) && serverHits?.query !== query.trim() && <button type="button" className="mailpane__server" disabled={serverBusy} onClick={() => void searchServer()}>{serverBusy ? 'Searching the server…' : 'Search the whole mailbox on the server too'}</button>}
            {serverHits?.error && serverHits.query === query.trim() && <p role="status" className="mailpane__none">The server could not be searched: {serverHits.error}</p>}
            {query.trim() && serverHits && !serverHits.error && serverHits.query === query.trim() && extra.length === 0 && <p role="status" className="mailpane__note">Searched the server too: no other matches.</p>}
            <div className="mailpane__groups">
            {folder?.kind === 'inbox' && <ProbablySpam items={spamItems} {...(canRun ? { readOnlyNote: 'Only listed: nothing is moved' } : {})} onMoveAll={() => void act({ type: 'junk' }, inFolder.filter((m) => spamItems.some((s) => s.threadId === m.threadId)))} onNotSpam={notSpam} />}
            {folder?.kind === 'inbox' && <NewSenders
              fresh={screened.fresh} blocked={screened.blocked} blockedList={[...blockedSenders].sort()} moves={can.move && folders.some((f) => f.kind === 'junk')}
              onAllow={allowSender} onBlock={(s) => void blockSender(s)} onUnblock={unblock}
              onOpen={(s) => { setSent(undefined); setOpenId(s.messages[0]!.id) }}
            />}
            </div>
            <div className="mailpane__body" ref={listBox}>
              {shown.length > 0
                ? <MessageList
                    key={folder?.id}
                    messages={shown} threaded={threaded} {...(folder?.kind === 'sent' || folder?.kind === 'drafts' ? { recipientsIn: folder.id } : {})} height={listHeight} activeId={openId} onOpen={(id) => { setSent(undefined); setOpenId(id) }}
                    {...(can.move ? { selectionActions: (ids: string[], clear: () => void) => <MailActionButtons can={can} folders={folders} {...(folder ? { here: folder } : {})} onDo={(verb) => { clear(); void act(verb, byId(ids)) }} /> } : {})}
                    {...(can.move && phone ? { wrapRow: (ids: string[], row: React.ReactNode, style: React.CSSProperties, key: string) => (
                      <SwipeRow
                        key={key} style={style}
                        // Delete stays on the open message and on selected rows (press and hold a row).
                        labels={{ ...(folder?.kind !== 'archive' && folders.some((f) => f.kind === 'archive') ? { archive: 'Archive' } : {}), ...(canSnooze ? { later: 'Snooze' } : {}) }}
                        onAction={(a) => void act(a === 'archive' ? { type: 'archive' } : { type: 'snooze', until: snoozeChoices(new Date())[1]!.until }, byId(ids))}
                      >{row}</SwipeRow>
                    ) } : {})}
                  />
                : <p className="mailpane__none">{query.trim() ? 'No message matches your search.' : `Nothing in ${folderTitle}${sample.sample ? ' in this sample' : ''}.`}</p>}
            </div>
            {(listUndo || mail.problem || (sent && !open)) && (
              <div className="mail-done">
                {listUndo && <div className={inChat ? 'mail-done__twin' : decidedShown && decided?.kind === 'noReply' ? 'mail-done__todo-twin' : undefined}><ConfirmBar text={listUndo.text} onUndo={pressUndo} /></div>}
                {mail.problem && (
                  <div role="alert" className="mail-done__problem mail-done__dismissable">
                    <span>{mail.problem}</span>
                    <button type="button" className="email__iconbtn" aria-label="Dismiss" title="Dismiss" onClick={() => { mail.say(undefined); keepFocus() }}>×</button>
                  </div>
                )}
                {sent && !open && <p role="status" className="mail-done__sent">{sent}</p>}
              </div>
            )}
          </div>
        }
        reader={
          open ? (
            <>
              <MailReader
                key={open.id}
                message={open}
                note={<>
                  <ReasonStrip items={openTodo} threadId={open.threadId} />
                  {canRun && <SummaryLine at={`${open.threadId}:${openRow[0]?.id}`} kept={summaries.current} run={() => resultOf(app.start('oneLine', { threadId: open.threadId }))} />}
                </>}
                {...(spamOfOpen ? { spamReason: spamOfOpen.reason } : {})}
                actions={(
                  <div className="mail-actions" role="toolbar" aria-label="Message actions">
                    {(can.send || can.saveDraft) && (
                      <>
                        <button type="button" className="reply__primary" onClick={() => reply(open)}>Reply</button>
                        {!(phone && can.move) && everyone(open) && <button type="button" className="email__iconbtn" aria-label="Reply all" title="Reply all" onClick={() => replyAll(open)}><MailIcon name="replyAll" /></button>}
                        {!(phone && can.move) && <button type="button" className="email__iconbtn" aria-label="Forward" title="Forward" onClick={() => forward(open)}><MailIcon name="forward" /></button>}
                      </>
                    )}
                    <MailActionButtons
                      can={can} folders={folders} {...(folder ? { here: folder } : {})} onDo={(verb) => void act(verb, openRow)}
                      compact={phone} unread={openRow.some((m) => !m.flags.read)}
                      extra={phone && (can.send || can.saveDraft) ? [...(everyone(open) ? [{ label: 'Reply all', run: () => replyAll(open) }] : []), { label: 'Forward', run: () => forward(open) }] : []}
                    />
                    {/* a read-only account offers this too: it changes nothing */}
                    <ExportMenu className="mail-actions__save" buttonClass="email__iconbtn" text="Save this conversation" choices={TEXT_CHOICES}
                      onExport={(format) => { const doc = mailDocument(openRow.length > 0 ? openRow : [open]); void exportText(format, doc.markdown, { title: doc.title, generator: 'Aielia Email' }).catch(() => say('The conversation could not be saved.')) }} />
                  </div>
                )}
              />
              <div className="composing">
                <div ref={writingAt}>{writing}</div>
                {writing && (
                  <details className="voice-fold">
                    <summary>Your writing style</summary>
                    <VoiceSettings accountId={sample.provider.account.id} {...(canRun ? { onLearn: (profile) => run('learnVoice', { profile }) } : {})} />
                  </details>
                )}
              </div>
              {sent && <p role="status" className="mail-done__sent">{sent}</p>}
              {discardedOverMail && <div className="mail-done"><ConfirmBar text={decided!.text} onUndo={pressUndo} /></div>}
            </>
          ) : writing ? <div ref={writingAt}>{writing}</div> : <ReaderEmpty unread={unread} />
        }
        chat={chat}
      />
      {palette}
    </>
  )
}
