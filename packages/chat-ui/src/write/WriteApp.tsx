import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { dropDraft, dropDrafts, putDraft, readDraft, useDraft, writeDraft, KEEP_DRAFT, useDropDraftsOfRemoved } from '../shared-ui/drafts'
import { pageLeaving } from '../shared-ui/page-leaving'
import { movedCursor, textKey } from './box-text'
import { createThrottledSink, mergeText, runWriteJob, createArticleFlow, createArticleNamed, renameArticleFlow, openVersionFlow, deriveStyleFlow, addSourceAndPlaceFlow, placeSourceFlow, removeRepoFlow, pickFolderFlow, useFolderFileFlow, addNoteFlow, growSelectionStep, shrinkSelectionStep, doubleClickSelectionStep, verifyFromChatFlow, checkFromChatFlow, prepareFromChatFlow, prepareFromText as prepareFromTextShared, publishFlow, exportArticleFlow, keepExportedVersion, sendChatTurn, resendLastTurn, verifyInRepoFlow, pickRepoFolderFlow, dropFilesFlow, importArticleWork, openPageWork, emptyFileLine, type ImportPorts, type RepoCheckPorts, createJobRunner, sideRoom, storageProblem, TurnAbortedError, textFingerprint, usageText, stepText, failureTextWith, CLAIM_STATUS_LABEL, sectionUnderCursor, type Job, attachUsageToLastReply, verifyReportText, sourceReadNotice, titleBase, busyTitle, doneTitle, markdownToClipboardHtml } from '@buildaharness/runtime'
import { SpendBadge } from '../shared-ui/SpendBadge'
import { type WorkKind, NAME_CLOSE, NAME_OPEN, describeSectionChange, summarizeSectionChange, workPlan, litRange, modelFailureHint, modelLabel, githubRepoReader, parseGithubRepoAddress, type FolderReader, expandSelection, summarizeVerify, summarizeArticleSources, type VerifyReport, textPieces, collectIssues, parseLineRange, sourceKindForFile, computeReadiness, effectiveSourceStatus, openWork, estimateResolve, type JobRecord, citedSourceCount, markdownWithSources, issueCount, textUnitAt, autosaveStep, CHANGED_WHILE_TYPING, issuesInRange, unitOfSelection, shouldDeriveStyle, type ArticleBundle, type ChangeSummary, type DependencyKind, type IssueCategory, type WritePermissions, claimResultLine, typicalMs, usuallyText } from '@buildaharness/aielia'
import { clearHandoff, incomingHandoff, HANDOFF_EVENT } from '../handoff'
import type { ChatAction } from './AdjustBar'
import { ArticleSwitcher, type ArticleItem } from './ArticleSwitcher'
import { ExportMenu, type ExportFormat } from './ExportMenu'
import { printDocument } from '../shared-ui/print-document'
import { saveFile } from '../save-file'
import { readFileText } from './file-text'
import { readWordFile } from './word-import'
import { applyJobEvent, isStopped, jobStep, type Step } from './work-step'
import { AppShell } from '../shared-ui/AppShell'
import { ChatPane, type ChatLine, type ChatMode, type WorkProgress } from './ChatPane'
import { HistoryPanel, type VersionRow } from './HistoryPanel'
import { VersionOutline, VersionView, type Viewing } from './VersionView'
import { TextHistory } from './TextHistory'
import { IdeasPanel } from './IdeasPanel'
import { StylePanel } from './StylePanel'
import { MarkedText } from './MarkedText'
import { IssuesPanel, type ResolveNote } from './IssuesPanel'
import { LinksPanel } from './LinksPanel'
import { SourcesPanel } from './SourcesPanel'
import { OutlinePanel } from './OutlinePanel'
import { SettingsPane } from './SettingsPane'
import type { Connection } from '../shared-ui/connection'
import { forgetConnection } from './write-config'
import { TextNotes, looksLikeLink, type NoteKind } from './TextNotes'
import { DialogProvider, useDialogs } from '../shared-ui/dialogs'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { panelOverlays } from '../shared-ui/panel-overlays'
import { takeReturnToConnection } from '../shared-ui/connection-return'
import type { WriteServices } from './write-services'
import { SampleNotice } from './SampleNotice'
import { SAMPLE_ARTICLE_ID, buildSampleChat } from './sample-article'
import { PreviewView } from './PreviewView'
import { StatusCounts } from './StatusCounts'
import type { AppId } from '../app-switch'
import './write.css'
import { forgetScreen } from '../shared-ui/forget-screen'
import { safeStorage } from '../shared-ui/safe-storage'

/** The kinds of job that can change the article's text, so that what they changed is lit afterwards. */
/** The kinds of job that call the model; they leave a trace in the chat. Any other job does so only if it turns out to have made a call. */
const CHAT_MODE_KEY = 'aielia-write:chat-mode'
const MODEL_KINDS = new Set<WorkKind>(['edit', 'draft', 'suggest', 'answer', 'verify', 'check', 'resolve', 'prepare', 'style'])
const CHANGES_TEXT = new Set<WorkKind>(['edit', 'draft', 'change', 'resolve', 'files', 'import', 'page'])
/** How long a banner message stays before it clears itself. */
const BANNER_MS = 10_000

type Tab = 'text' | 'style' | 'ideas' | 'issues' | 'sources' | 'history' | 'chat' | 'settings'

/** What the text pane shows: the article, a formatted preview of it, or its outline. */
type TextView = 'text' | 'preview' | 'outline'

/** The tabs that open a side panel, in the rail's order; Text and Chat are panes of their own. */
const SIDE_TABS: { id: Exclude<Tab, 'text' | 'chat'>; label: string }[] = [
  { id: 'style', label: 'Style' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'issues', label: 'Issues' },
  { id: 'sources', label: 'Sources' },
  { id: 'history', label: 'History' },
  { id: 'settings', label: 'Settings' },
]

const RAIL_ICONS: Record<Tab, string> = {
  text: 'M5 5h14M5 9h14M5 13h14M5 17h9',
  style: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  ideas: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  issues: 'M12 3 2.5 20h19L12 3zM12 10v4M12 17h.01',
  sources: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h6M9 16h6',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2',
  chat: 'M4 5h16v11H9l-5 4z',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
}

/** The desktop layout starts at 960 px (see shared-ui/styles/frame.css). jsdom has no matchMedia, which reads as a phone. */
/** The side rail layout (tablet and desktop) starts at 640 px; below that the rail is a bottom bar and the chat is a sheet. See shared-ui/styles/frame.css. */
/** How far down the box the line holding `at` starts, counting wrapped lines: the text before it is laid out in a hidden copy of the box. */
function topOfPosition(ta: HTMLTextAreaElement, at: number): number {
  const cs = getComputedStyle(ta)
  const mirror = document.createElement('div')
  for (const prop of ['font', 'letterSpacing', 'lineHeight', 'paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth', 'boxSizing', 'tabSize'] as const) mirror.style[prop] = cs[prop]
  mirror.style.width = `${ta.clientWidth + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)}px`
  mirror.style.cssText += ';position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;top:0;left:-9999px;'
  mirror.textContent = ta.value.slice(0, at)
  const mark = document.createElement('span')
  mark.textContent = '\u200b'
  mirror.appendChild(mark)
  document.body.appendChild(mirror)
  const top = mark.offsetTop
  document.body.removeChild(mirror)
  return top
}

export { textFingerprint, usageText, stepText }
/** Money spent before the token counts were kept would read as "0 tokens" beside it, so the count is left out then. */
const shownTokens = (s: { usd: number; inputTokens: number; outputTokens: number }): number | undefined => (s.inputTokens + s.outputTokens === 0 && s.usd > 0 ? undefined : s.inputTokens + s.outputTokens)
export const failureText = (what: string, err: unknown, backend?: string): string => failureTextWith(modelFailureHint, what, err, backend)

const isDesktop = (): boolean => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 960px)').matches === true
const isWide = (): boolean => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 640px)').matches === true

const STATUS_LABEL = CLAIM_STATUS_LABEL

const sectionAt = sectionUnderCursor

let lineId = 0

/** Said when typed words took the place of the same words changed by someone else. */
const TYPED_OVER = `You and Aielia changed the same words. Yours are kept; the other text is in History (“${CHANGED_WHILE_TYPING}”).`

/** Said when the text being typed could not be stored. It is still in the box (and noted for a reload), so nothing is to be typed again. */
export const saveFailureText = (err: unknown): string => `Your latest changes are not saved yet. ${storageProblem(err) ?? (err instanceof Error ? err.message : String(err))}`

/** A step that reports nowhere: for a small action done while a job is running. */
const IDLE_STEP: Step = Object.assign((): void => undefined, { quiet: (): void => undefined, note: (): void => undefined, stopped: () => false, signal: new AbortController().signal })

/** Where the chat lines are kept, so a reload does not erase the conversation. */
export const CHAT_LINES_KEY = 'chat-lines'
/** Everything the chat shows is stored; the cap only keeps a years-long chat from growing without end. */
const MAX_SAVED_LINES = 5000
/** Where the job runner marks the action running now, so that a page closed in the middle of it is told about it on the next start. */
const PENDING_KEY = 'chat-pending'
/** Written when an article is deleted, so that other tabs hear of it at once (a `storage` event). */
export const DELETED_SIGNAL_KEY = 'aielia-write:deleted'
const lineIsAbout = (l: ChatLine, gone: (articleId: string) => boolean): boolean => Boolean((l.articleId && gone(l.articleId)) || (l.undo && gone(l.undo.articleId)))
/** Sizes the writer dragged the panes to, in pixels; a missing one is the pane's normal size. */
interface Layout { panel?: number; chat?: number; dock?: number }
const LAYOUT_KEY = 'aielia-write.layout'
function loadLayout(): Layout {
  try {
    const raw: unknown = JSON.parse(safeStorage.getItem(LAYOUT_KEY) ?? '{}')
    const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    return { panel: n(o.panel), chat: n(o.chat), dock: n(o.dock) }
  } catch { return {} }
}
/** The room the text keeps for itself when a side pane is dragged wider. */
const MIN_TEXT = 300
const RAIL_WIDTH = 76
const SAMPLE_CHAT_TEXTS = new Set(buildSampleChat().map((l) => l.text))

/** What the page keeps in the browser's own storage besides the articles. */
const LOCAL_KEYS = ['aielia-write.dock', LAYOUT_KEY, DELETED_SIGNAL_KEY]
const isChatLine = (x: unknown): x is ChatLine => typeof x === 'object' && x !== null && typeof (x as ChatLine).id === 'number' && ((x as ChatLine).from === 'you' || (x as ChatLine).from === 'aielia') && typeof (x as ChatLine).text === 'string'

type WriteAppProps = {
  services: WriteServices
  connection?: { value: Connection; onSave: (c: Connection) => void; onForget: () => void }
  /** Called when the writer deleted all their data, so the host can start the page afresh (its models and spending were reset). */
  onDeleted?: () => void
  /** Switches to the other screen (the chat). Set where there is one; the title then shows the Chat/Write drop-down. */
  appSwitch?: (target: AppId) => void
  /** The Publish button is hidden for now; the publish flow itself is kept (and tested) for when it comes back. */
  showPublish?: boolean
  /** Something the host has to tell the writer once the page is up (a connection the browser would not keep). */
  startNotice?: string
  /** Set when the page is the keyless sample: a one-line note at the top says so, with a way to add a key. */
  sample?: { onAddKey: () => void }
}

export function WriteApp(props: WriteAppProps): React.JSX.Element {
  return <DialogProvider><WriteAppBody {...props} /></DialogProvider>
}

function WriteAppBody({ services, connection, onDeleted, appSwitch, showPublish = false, sample, startNotice }: WriteAppProps): React.JSX.Element {
  const { service, port, store } = services
  const dialogs = useDialogs()
  const [articles, setArticles] = useState<ArticleItem[]>([])
  const [activeId, setActiveIdState] = useState<string | undefined>()
  // Which article is open right now, for work that finishes later: it must not put its article into the box of another one.
  const activeIdRef = useRef<string | undefined>(undefined)
  const setActiveId = useCallback((id: string | undefined): void => { activeIdRef.current = id; setActiveIdState(id) }, [])
  const [bundle, setBundleState] = useState<ArticleBundle | undefined>()
  const [draft, setDraft] = useState('')
  const draftShown = draft
  /** The article the box holds and the stored text the box was last in step with. */
  const savedRef = useRef<{ id: string; text: string } | undefined>(undefined)
  /** A draft being written by a job is shown in the box as it arrives; the box takes no typing meanwhile. */
  const [writing, setWriting] = useState(false)
  const [tab, setTab] = useState<Tab>(() => (isWide() ? 'style' : 'text'))
  const [view, setView] = useState<TextView>('text')
  // The issue groups a count in the status line asked to see; `n` makes asking again count.
  const [issueFocus, setIssueFocus] = useState<{ categories: IssueCategory[]; n: number } | undefined>()
  // Where to put the cursor once the text is on screen again (a section picked in the outline).
  const pendingJump = useRef<number | null>(null)
  // Desktop: the side panel opens when a rail button is clicked and closes when it is clicked again.
  // On a tablet the panel floats over the text, so it starts closed there; on a desktop it has its own column and starts open.
  // The side panel starts closed on every visit and refresh: the text and the chat get the room, and a click on a rail icon opens its pane.
  const [railOpen, setRailOpen] = useState<boolean>(false)
  const [versions, setVersions] = useState<VersionRow[]>([])
  const [working, setWorking] = useState<ChangeSummary | undefined>(undefined)
  const [viewing, setViewing] = useState<Viewing | null>(null)
  /** Which text the main window shows when a version is open: the article now, or that version. */
  const [showHistory, setShowHistory] = useState(false)
  /** Set below, once everything it needs is declared: drops what this tab holds for articles deleted elsewhere. */
  const noticeDeletedRef = useRef<() => Promise<boolean>>(async () => false)
  // Saving the text and saving a version both read and write the stored article, so they run one after the other.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const enqueue = (work: () => Promise<unknown>): void => { queue.current = queue.current.then(work, work).catch(async (err) => { if (!(await noticeDeletedRef.current())) setNotice(saveFailureText(err)) }) }
  const draftRef = useRef('')
  /** Where the sentence being edited starts, for deciding when the writer has moved on to another one. */
  const sentenceRef = useRef<number | null>(null)
  const [versionsTick, setVersionsTick] = useState(0)
  /** The box under the text (comments, sources, issues, links, history of the selected text) can be hidden to give the text the whole page. */
  const [dockOn, setDockOn] = useState<boolean>(() => safeStorage.getItem('aielia-write.dock') !== 'off')
  // Hiding or showing the box removes the button pressed, so the focus goes to the one that undoes it.
  const dockToggled = useRef(false)
  useEffect(() => {
    if (!dockToggled.current) return
    dockToggled.current = false
    mainRef.current?.querySelector<HTMLElement>(dockOn ? '.write__dock > .write__dockchev' : '.write__dockchev--show')?.focus({ preventScroll: true })
  }, [dockOn])
  const toggleDock = (): void => { dockToggled.current = true; const next = !dockOn; setDockOn(next); safeStorage.setItem('aielia-write.dock', next ? 'on' : 'off') }
  const [layout, setLayout] = useState<Layout>(loadLayout)
  const mainRef = useRef<HTMLElement | null>(null)
  // Back from saving or forgetting the connection, which built this screen anew.
  const toConnection = useRef(false)
  useEffect(() => {
    if (!takeReturnToConnection()) return
    toConnection.current = true
    setTab('settings')
    setRailOpen(true)
  }, [])
  useEffect(() => {
    if (!toConnection.current) return
    const field = mainRef.current?.querySelector<HTMLElement>('.write__panel select[aria-label="Provider"], .write__sample-add')
    if (!field) return
    toConnection.current = false
    field.focus()
  })
  const resize = (key: keyof Layout, px: number | undefined): void => setLayout((l) => {
    const next = { ...l, [key]: px }
    safeStorage.setItem(LAYOUT_KEY, JSON.stringify(next))
    return next
  })
  const widthOf = (selector: string, fallback: number): number => mainRef.current?.querySelector(selector)?.getBoundingClientRect().width || fallback
  const roomFor = (other: number): number => sideRoom({ area: mainRef.current?.clientWidth ?? 1200, taken: [RAIL_WIDTH, other], keep: MIN_TEXT })
  /** On a tablet the side panel floats over the text, so it takes no room from it (and the chat may use all but the text's minimum). */
  const panelTakesRoom = (): boolean => railOpen && isDesktop()
  /** The frame's column widths, kept where they have always been, beside the height of the box under the text. */
  const paneOf = (key: string): 'panel' | 'chat' => (key.endsWith('.chatWidth') ? 'chat' : 'panel')
  const layoutStore = { getItem: (key: string): string | null => String(loadLayout()[paneOf(key)] ?? ''), setItem: (key: string, value: string): void => resize(paneOf(key), Number(value) || undefined), removeItem: (key: string): void => resize(paneOf(key), undefined) }
  // Every message the app has for the writer goes into the chat; the banner only repeats the latest one where the chat is not on screen.
  const [banner, setBannerText] = useState<{ text: string; inChat: boolean } | null>(null)
  // The banner goes away on its own; a newer message is a new object, so it restarts the timer.
  useEffect(() => {
    if (!banner) return
    const timer = setTimeout(() => setBannerText(null), BANNER_MS)
    return () => clearTimeout(timer)
  }, [banner])
  /**
   * Only an action that calls the model leaves a trace in the chat. An action that does not (opening, renaming, saving a setting)
   * reports in the banner. A job that might call the model holds its lines until it has finished and drops them if no call was made.
   */
  const sayInChatRef = useRef<(text: string) => void>(() => undefined)
  const [chat, setChatRaw] = useState<ChatLine[]>([])
  /** The article the running job is about, which is not the open one when the writer has moved on meanwhile. */
  const jobAbout = useRef<string | undefined>(undefined)
  /** Changes the chat, marking each new line with the article it is about. */
  const setChat = useCallback((change: React.SetStateAction<ChatLine[]>): void => {
    const about = jobAbout.current ?? activeIdRef.current
    setChatRaw((was) => {
      const next = typeof change === 'function' ? change(was) : change
      const had = new Set(was.map((l) => l.id))
      return about ? next.map((l) => (had.has(l.id) || l.articleId ? l : { ...l, articleId: about })) : next
    })
  }, [])
  const jobTrace = useRef<{ mode: 'chat' | 'held'; held: ChatLine[] } | null>(null)
  /** What the running job has said, so a failure it already told is not told twice. */
  const saidInJob = useRef<string[]>([])
  const trace = useCallback((from: 'you' | 'aielia', text: string): void => {
    saidInJob.current.push(text)
    const line: ChatLine = { id: ++lineId, record: true, from, text }
    const job = jobTrace.current
    // Outside a job, a line comes from a flow that goes on to call the model (a verify or prepare request), so it belongs in the chat.
    if (!job || job.mode === 'chat') { setChat((c) => [...c, line]); return }
    job.held.push(line)
    if (from === 'aielia') setBannerText({ text, inChat: false })
  }, [setChat])
  /** Adds a line to the chat. Numbered now, not when React runs the update, so a job can tell at once whether it has said anything. */
  const addLine = useCallback((line: Omit<ChatLine, 'id'>): void => { saidInJob.current.push(line.text); const id = ++lineId; setChat((c) => [...c, { id, ...line }]) }, [setChat])
  /** A message from the interface itself: a trace in the chat only while a model job is running, otherwise the banner. */
  const sayInChat = useCallback((text: string): void => {
    if (jobTrace.current) trace('aielia', text)
    else setBannerText({ text, inChat: false })
  }, [trace])
  sayInChatRef.current = sayInChat
  const setNotice = useCallback((text: string | null): void => {
    if (!text) { setBannerText(null); return }
    sayInChat(text)
    if (jobTrace.current?.mode === 'chat') setBannerText({ text, inChat: true })
  }, [sayInChat])
  /** What a command sent through the chat is doing right now, shown as the last line of the chat until the result or the error replaces it. */
  const [progress, setProgress] = useState<WorkProgress | null>(null)
  const jobRef = useRef<Job<void> | null>(null)
  // Stop, the interrupted marker, the activity record and the cost of each action are the shared job part's.
  const jobs = useMemo(() => createJobRunner({ spend: services.spend, activity: services.activity,
    // A job that fails because the page is going has not ended: its note stays, to be told on the next visit.
    pending: { store: { getSetting: (k) => services.store.getSetting(k), setSetting: (k, v) => (pageLeaving() ? Promise.resolve() : services.store.setSetting(k, v)) }, key: PENDING_KEY } }), [services.spend, services.activity, services.store])
  /** The text as it was when a job that changes the article began; when the article changes under it, the passage that changed is lit for a moment. */
  const flashFrom = useRef<string | null>(null)
  const lastTyped = useRef(0)
  const [flash, setFlash] = useState<{ start: number; end: number } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // What has been spent follows every model call, so the header is right while a command is still running.
  const [spendTick, setSpendTick] = useState(0)
  // A file dragged over anywhere in the window is added to the sources when dropped.
  const [dropping, setDropping] = useState(false)
  useEffect(() => services.spend.subscribe(() => setSpendTick((n) => n + 1)), [services.spend])
  const [activityTick, setActivityTick] = useState(0)
  useEffect(() => {
    if (!startNotice) return
    setChatRaw((c) => (c.some((l) => l.text === startNotice) ? c : [...c, { id: ++lineId, from: 'aielia', text: startNotice }]))
    setBannerText({ text: startNotice, inChat: true })
  }, [startNotice])
  const { value: chatInput } = useDraft('composer:write', '')
  const setChatInput = useCallback((text: string): void => writeDraft('composer:write', text, ''), [])
  // What earlier jobs took, for the estimate shown before "Check all" and "Resolve all".
  const [jobRecords, setJobRecords] = useState<readonly JobRecord[]>([])
  useEffect(() => { void services.activity.read().then(setJobRecords, () => undefined) }, [services.activity, activityTick])
  // Auto reads each message and decides; a mode the writer picks stays until they pick another (kept in this browser only).
  const [chatMode, setChatModeState] = useState<ChatMode>(() => {
    const v = safeStorage.getItem(CHAT_MODE_KEY); return v === 'answer' || v === 'suggest' || v === 'edit' ? v : 'auto'
  })
  const setChatMode = (m: ChatMode): void => { setChatModeState(m); safeStorage.setItem(CHAT_MODE_KEY, m) }
  // Until the writer picks a mode, a chat with no article, or an empty one, writes the article; otherwise it answers.
  // Where the cursor or selection is in the text: the comments and sources under it are for that text.
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [notes, setNotes] = useState<ResolveNote[]>([])
  const [, setModelTick] = useState(0)
  const [perms, setPerms] = useState<WritePermissions | undefined>()
  const permsRef = useRef<WritePermissions | undefined>(undefined)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const textRef = useRef<HTMLTextAreaElement | null>(null)
  const cursor = useRef<{ start: number; end: number } | undefined>()
  /** Puts a text in the box that the writer did not type, keeping the cursor where it was in the words. */
  const setBox = useCallback((text: string): void => {
    const box = textRef.current
    if (box && document.activeElement === box && box.value !== text) cursor.current = { start: movedCursor(box.value, text, box.selectionStart), end: movedCursor(box.value, text, box.selectionEnd) }
    draftRef.current = text
    setWriting(false)
    setDraft(text)
  }, [])
  useLayoutEffect(() => {
    if (cursor.current) textRef.current?.setSelectionRange(cursor.current.start, cursor.current.end)
    cursor.current = undefined
  }, [draft])
  const chatModel = services.models.chat()
  const inSample = Boolean(sample)

  const refreshList = useCallback(async () => setArticles(await service.list()), [service])
  const noted = bundle?.meta
  useDropDraftsOfRemoved(noted?.id, noted ? [...noted.comments, ...noted.corrections, ...noted.suggestions].map((x) => x.id) : [],
    (key, id) => key.startsWith(`write:${noted!.id}:`) && key.endsWith(`:${id}`))
  /** The open article's record. Work started on another article reports its own, which is not shown here. */
  const setBundle = useCallback((b: ArticleBundle | undefined): void => { if (!b || b.meta.id === activeIdRef.current) setBundleState(b) }, [])
  /**
   * Stores what is in the box, or what was noted as typed, over whatever is stored now (the service puts the two together), and brings the
   * box up to date. Everything that saves the text goes through here.
   */
  const saveText = useCallback(async (id: string, options: { analyze?: boolean; model?: string } = {}) => {
    const note = readDraft<string>(textKey(id))
    const held = savedRef.current?.id === id ? savedRef.current : undefined
    if (!note && !held) return undefined
    const text = note?.value ?? held!.text
    let out
    try { out = await service.updateText(id, text, { ...options, base: note ? (JSON.parse(note.base) as string) : held!.text }) } catch (e) {
      // Deleted while this was on its way: that is said by the check, and there is nothing to save to.
      await noticeDeletedRef.current()
      if (!(await service.list()).some((a) => a.id === id)) { dropDraft(textKey(id)); return undefined }
      throw e
    }
    adopt(id, text, out.bundle.markdown)
    if (out.conflict) sayInChatRef.current(TYPED_OVER)
    return out
  }, [service]) // eslint-disable-line react-hooks/exhaustive-deps
  /** `sent` is now stored as `stored`; what was typed after `sent` stays in the box, on top of `stored`. */
  function adopt(id: string, sent: string, stored: string): void {
    const note = readDraft<string>(textKey(id))
    const box = note && note.value !== sent ? mergeText(sent, note.value, stored).text : stored
    if (box === stored) dropDraft(textKey(id))
    else putDraft(textKey(id), { base: JSON.stringify(stored), value: box })
    if (savedRef.current?.id !== id) return
    savedRef.current = { id, text: stored }
    if (box !== draftRef.current) setBox(box)
  }
  /** Articles this tab has deleted itself, so that they are not announced as deleted elsewhere. */
  const deletedHere = useRef<Set<string>>(new Set())
  const knownArticles = useRef<ArticleItem[]>([])
  knownArticles.current = articles
  const noticing = useRef<Promise<boolean> | null>(null)
  /**
   * Drops everything this tab still holds for articles that are gone from storage (deleted in another tab): their drafts, their chat lines and,
   * if one was open, its text, so that none of it is written back. Says so. Resolves to true when the open article was one of them.
   */
  const noticeDeleted = (): Promise<boolean> => (noticing.current ??= (async () => {
    const list = await service.list()
    const there = new Set(list.map((a) => a.id))
    const held = [...knownArticles.current.map((a) => a.id), activeIdRef.current, savedRef.current?.id]
    const gone = new Set<string>()
    for (const id of held) if (id && !there.has(id) && !deletedHere.current.has(id) && !(await store.load(id))) gone.add(id)
    if (gone.size === 0) return false
    const isGone = (id: string): boolean => gone.has(id)
    const names = [...gone].map((id) => { const a = knownArticles.current.find((x) => x.id === id); return `“${(a?.name ?? a?.title) || 'Untitled'}”` })
    const open = activeIdRef.current
    const openGone = Boolean(open && gone.has(open))
    if (jobAbout.current && gone.has(jobAbout.current)) jobRef.current?.stop('hard')
    for (const id of gone) { deletedHere.current.add(id); dropDraft(textKey(id)); dropDrafts(`write:${id}:`); styleTried.current.delete(id) }
    knownArticles.current = list
    setArticles(list)
    const text = `${names.join(' and ')} ${gone.size === 1 ? 'was' : 'were'} deleted in another tab or window. Nothing more is saved to ${gone.size === 1 ? 'it' : 'them'}.`
    setChatRaw((c) => [...c.filter((l) => !lineIsAbout(l, isGone) && (list.length > 0 || l.articleId)), { id: ++lineId, from: 'aielia', text }])
    if (openGone) {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      savedRef.current = undefined
      setNotes([]); setSelection(null); setViewing(null); setShowHistory(false)
      setBundle(undefined); setBox(''); setActiveId(undefined)
      if (list[0]) { setActiveId(list[0].id); await port.setActive(list[0].id); await reload(list[0].id) }
    }
    setBannerText({ text, inChat: true })
    return openGone
  })().finally(() => { noticing.current = null }))
  noticeDeletedRef.current = noticeDeleted
  useEffect(() => {
    const check = (): void => void noticeDeletedRef.current().catch(() => undefined)
    const onStorage = (e: StorageEvent): void => { if (e.key === DELETED_SIGNAL_KEY) check() }
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', check)
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener('focus', check) }
  }, [])
  const reload = useCallback(
    async (id: string) => {
      let b: ArticleBundle
      try { b = await service.get(id) } catch (e) {
        if ((await service.list()).some((a) => a.id === id)) throw e
        await noticeDeletedRef.current()
        return
      }
      // Typed and not stored (while a job ran, or before a reload or a close): put together with what is stored now, never dropped.
      let note = readDraft<string>(textKey(id))
      const merged = (): ReturnType<typeof mergeText> | undefined => (note && note.value !== b.markdown ? mergeText(JSON.parse(note.base) as string, note.value, b.markdown) : undefined)
      if (merged()?.conflict) {
        await service.saveVersion(id, CHANGED_WHILE_TYPING)
        sayInChatRef.current(TYPED_OVER)
        b = await service.get(id)
        note = readDraft<string>(textKey(id))
      }
      if (id !== activeIdRef.current) return
      setBundle(b)
      const both = merged()
      savedRef.current = { id, text: b.markdown }
      setBox(both?.text ?? b.markdown)
      sentenceRef.current = null
      if (!both || both.text === b.markdown) return dropDraft(textKey(id))
      putDraft(textKey(id), { base: JSON.stringify(b.markdown), value: both.text })
      enqueue(() => saveText(id, { analyze: false }).then(async () => setBundle(await service.get(id))))
    },
    [service, setBundle, setBox, saveText], // eslint-disable-line react-hooks/exhaustive-deps
  )

  /** Another app asked for one article. The sample keeps nothing, so there it waits until a key is added. */
  const takeHandedOver = async (): Promise<string | undefined> => {
    const asked = incomingHandoff('open')
    const wanted = asked?.ref.app === 'write' && asked.ref.kind === 'article' ? asked : undefined
    if (wanted && inSample) setNotice(`Add your AI key to open “${wanted.title || 'your article'}”.`)
    else if (wanted) {
      // Anyone can write such a link, so a new article is made only after a yes.
      const title = wanted.title || 'Untitled article'
      const exists = (await service.list()).some((a) => a.id === wanted.ref.id)
      const yes = exists || (await dialogs.confirm(`Create a new article called “${title}”?`, { yes: 'Create' }))
      clearHandoff()
      if (yes) {
        await service.create(title, '', wanted.ref.id)
        await port.setActive(wanted.ref.id)
      }
    }
    if (!wanted || inSample) return undefined
    return (await service.list()).some((a) => a.id === wanted.ref.id) ? wanted.ref.id : undefined
  }
  const takeHandedOverRef = useRef(takeHandedOver)
  takeHandedOverRef.current = takeHandedOver
  const selectRef = useRef<(id: string) => Promise<void>>()
  // Handed over while this screen was kept out of sight.
  useEffect(() => {
    const taken = (): void => void takeHandedOverRef.current().then(async (id) => {
      if (!id) return
      await refreshList()
      await selectRef.current?.(id)
    }).catch((err) => setNotice(String(err)))
    window.addEventListener(HANDOFF_EVENT, taken)
    return () => window.removeEventListener(HANDOFF_EVENT, taken)
  }, [refreshList, setNotice])

  useEffect(() => {
    void services.permissions.get().then((p) => { permsRef.current = p; setPerms(p) }, (e) => setNotice(`Your settings could not be read: ${storageProblem(e) ?? (e instanceof Error ? e.message : String(e))}`))
    void (async () => {
      await takeHandedOverRef.current()
      await refreshList()
      const remembered = await port.getActive()
      const list = await service.list()
      const first = list.find((a) => a.id === remembered) ?? list[0]
      if (first) {
        setActiveId(first.id)
        await reload(first.id)
      }
    })().catch((err) => setNotice(String(err)))
  }, [service, port, refreshList, reload, services.permissions, setNotice, inSample, dialogs, setActiveId])

  // The chat comes back after a reload. It is saved only once the saved one has been read, so the empty start never overwrites it.
  const chatRead = useRef(false)
  const saveFailed = useRef(false)
  useEffect(() => {
    let live = true
    // Stays false when the stored chat cannot be read: saving would then put this visit's lines in place of the whole of it.
    let got = false
    void services.store.getSetting(CHAT_LINES_KEY).then((raw) => {
      if (!live) return
      got = true
      const saved = Array.isArray(raw) ? raw.filter(isChatLine) : []
      lineId = Math.max(lineId, ...saved.map((l) => l.id))
      setChatRaw((now) => [...saved, ...now])
      return jobs.interrupted().then((cut) => {
        if (!live || !cut) return
        if (!cut.label) return jobs.clearInterrupted()
        const note: ChatLine = { id: ++lineId, from: 'aielia', text: `“${cut.label}” was still running when this page was closed, so it may not have finished. Check the article and run it again if needed.` }
        setChatRaw((now) => [...now, note])
        // Stored before the marker goes, so a second reload right away cannot lose it; with the marker gone it is not said again.
        return services.store.setSetting(CHAT_LINES_KEY, [...saved, note].slice(-MAX_SAVED_LINES)).then(() => jobs.clearInterrupted())
      })
    }).catch(() => { if (live) setChatRaw((now) => [...now, { id: ++lineId, from: 'aielia', text: 'The earlier chat could not be read from storage, so it is not shown here. So that it is not written over, what is said now is not kept: reload to try again.' }]) }).finally(() => { if (live) chatRead.current = got })
    return () => { live = false }
  }, [services.store, jobs])
  const chatSaving = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (!chatRead.current) return
    chatSaving.current = chatSaving.current.then(async () => {
      // Another tab may have deleted an article since these lines were read: its lines are not written back.
      const there = new Set((await service.list()).map((a) => a.id))
      const lost = chat.some((l) => lineIsAbout(l, (id) => !there.has(id)))
      if (lost) await noticeDeletedRef.current()
      await services.store.setSetting(CHAT_LINES_KEY, chat.filter((l) => !lineIsAbout(l, (id) => !there.has(id))).slice(-MAX_SAVED_LINES))
    }).then(() => { saveFailed.current = false }, (e) => {
      // Said once, in the chat itself; the failing save is not retried by this line, or it would loop.
      if (saveFailed.current) return
      saveFailed.current = true
      trace('aielia', `The chat could not be stored, so it will not be here next time. ${storageProblem(e) ?? (e instanceof Error ? e.message : String(e))}`)
    })
  }, [chat, service, services.store, trace])

  useEffect(() => {
    if (!activeId) { setVersions([]); setWorking(undefined); return }
    void service.history(activeId).then((v) => setVersions(v as VersionRow[]), () => undefined)
    void service.changeSinceLastVersion(activeId).then(setWorking, () => undefined)
  }, [service, activeId, bundle, versionsTick])
  // An earlier version stays on screen while the article is saved underneath it; only opening another article ends the view.
  useEffect(() => { setViewing(null); setShowHistory(false) }, [activeId])
  useBackCloses(!!viewing && showHistory, () => { setShowHistory(false); setViewing(null) }, BACK_VIEW)
  // The banner that says how to leave a version goes when the version is left, however that was.
  const versionNotice = useRef('')
  const versionShown = !!viewing && showHistory
  useEffect(() => {
    if (!versionShown) setBannerText((b) => (b && b.text === versionNotice.current ? null : b))
  }, [versionShown])

  /**
   * Every action is a short conversation in the chat: the writer's action as a line, the progress as the last line while it runs, then
   * what came of it, or what went wrong. `announce` is false when the writer's own words already opened the exchange (a typed message).
   */
  const callFailed = useRef(false)
  async function run(label: string, work: (step: Step) => Promise<void>, announce = true, doneNote = '', kind: WorkKind = 'other', saysDone = true, explain = true): Promise<void> {
    // A small action while a job runs (opening another article, renaming) leaves that job's progress and chat lines alone.
    if (jobTrace.current && !MODEL_KINDS.has(kind)) {
      const about = jobAbout.current
      try {
        await work(IDLE_STEP)
        jobAbout.current = about
        if (saysDone) setBannerText({ text: `${label}: done.${doneNote}`, inChat: false })
      } catch (e) {
        jobAbout.current = about
        setBannerText({ text: `${label} did not finish: ${storageProblem(e) ?? (e instanceof Error ? e.message : String(e))}`, inChat: false })
      }
      return
    }
    callFailed.current = false
    services.clearModelError?.()
    const startedOn = activeIdRef.current
    const mark = lineId
    jobAbout.current = startedOn
    switchedByWriter.current = false
    const explained = async (step: Step): Promise<void> => {
      saidInJob.current = []
      const gate = services.stopGate
      if (gate) { gate.signal = step.signal; gate.cut = false }
      try { await work(step) } finally { if (gate) gate.signal = undefined }
      // The step running at the Stop was given up, so the job did not finish and is not said to have.
      if (gate?.cut) { gate.cut = false; throw new TurnAbortedError() }
      const failed = explain ? services.modelError?.() : undefined
      if (failed && !saidInJob.current.some((t) => t.includes(failed.replace(/[.\s]+$/, '')))) setNotice(failureText(`${label} did not work`, new Error(failed), services.backend))
    }
    await runWriteJob<WorkKind, Step, ChatLine>({
      jobs, spend: services.spend, lastLineId: () => lineId,
      traceHolder: { get: () => jobTrace.current, set: (v) => { jobTrace.current = v } },
      callsModel: (k) => MODEL_KINDS.has(k), changesText: (k) => CHANGES_TEXT.has(k),
      trace, sayInChat, makeStep: jobStep,
      // How long this kind of job usually takes for this writer, once there is enough history to say.
      usually: (k) => services.activity.read().then((r) => usuallyText(typicalMs(r, k)) ?? undefined),
      begin: ({ kind: k, label: l, startedAt }) => { setBusy(l); setBannerText(null); setProgress({ kind: k, label: l, stage: 0, startedAt }) },
      setUsually: (startedAt, usually) => setProgress((p) => (p && p.startedAt === startedAt ? { ...p, usually } : p)),
      onEvent: (e) => setProgress((p) => (p ? applyJobEvent(p, e) : p)),
      recorded: () => setActivityTick((t) => t + 1),
      markTextBefore: () => { flashFrom.current = draftRef.current },
      clearTextMark: () => { flashFrom.current = null },
      setRunning: (job) => { jobRef.current = job }, running: () => jobRef.current,
      reloadActive: async () => { const id = activeIdRef.current; if (id) await reload(id) },
      showHeld: (lines) => { setChat((c) => [...c, ...lines]); setBannerText(null) },
      attachUsage: (mark, usage) => setChat((c) => attachUsageToLastReply(c, mark, usage)),
      // The page may be gone when a delayed tidy-up runs (a test environment torn down).
      later: (fn, ms) => { setTimeout(() => { if (typeof window !== 'undefined') fn() }, ms) },
      // A job that failed part way leaves nothing of its half-written draft in the box.
      end: () => { setBusy(null); setWriting((was) => { if (was) setDraft(draftRef.current); return false }) },
      finishProgress: () => setProgress((p) => (p ? { ...p, finishing: true, detail: undefined, count: undefined, streamed: undefined } : p)),
      clearProgress: (started) => setProgress((p) => (started === null ? null : p && p.startedAt === started ? null : p)),
    }, label, explained, { announce, doneNote, kind, saysDone, callFailed: () => callFailed.current || services.modelError?.() !== undefined })
    // Deleted in another tab while this ran.
    await noticeDeleted()
    // What a job that made an article said is about that one, the lines from before it existed too.
    const made = jobAbout.current
    jobAbout.current = undefined
    if (made && made !== startedOn && !articles.some((a) => a.id === made)) setChatRaw((c) => c.map((l) => (l.id > mark || (!startedOn && l.id === mark && l.from === 'you' && !l.articleId) ? { ...l, articleId: made } : l)))
    // The writer moved to another article while the job ran: what it said is about the one it started on.
    if (MODEL_KINDS.has(kind) && switchedByWriter.current && startedOn && activeIdRef.current !== startedOn) {
      const was = (await service.list()).find((a) => a.id === startedOn)
      if (was) setChat((c) => [...c, { id: ++lineId, articleId: startedOn, from: 'aielia', text: `That was for “${was.name ?? was.title}”, not the article open now. Open it to see the result.` }])
    }
  }
  /** Stop was pressed: the work ends at its next step boundary, and the chat turn itself is cancelled. */
  const stopWork = (): void => jobRef.current?.stop('hard')
  /** A command the writer sent through the chat: the writer's line is already there, so it is not repeated. */
  const chatRun = (label: string, work: (step: Step) => Promise<void>, kind: WorkKind = 'other', saysDone = true, explain = true): Promise<void> => run(label, work, false, '', kind, saysDone, explain)

  /** Saves what is in the text box now, so a comparison, a restore or a batch starts from what the writer sees, not from the last autosave. */
  async function flushDraft(): Promise<void> {
    if (!activeId) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    const id = activeId
    const saved = queue.current.then(() => saveText(id, { analyze: false }))
    queue.current = saved.then(() => undefined, () => undefined)
    await saved
  }
  /** The service as the chat's own flows see it: saving the open article's text saves the box, over what is stored now. */
  const boxService = useMemo(() => new Proxy(service, {
    get(target, name) {
      if (name === 'updateText') {
        return (id: string, text: string, options?: { analyze?: boolean; model?: string }) => (savedRef.current?.id === id ? saveText(id, options) : target.updateText(id, text, options))
      }
      const member = Reflect.get(target, name, target) as unknown
      return typeof member === 'function' ? member.bind(target) : member
    },
  }), [service, saveText])

  /** Runs a change to the article that starts from the saved text, then shows the result. */
  // Growing the selection by sentence, paragraph, section: the earlier selections are kept so it can shrink back.
  const growth = useRef<{ range: { start: number; end: number }; unit: string }[]>([])
  const [grownUnit, setGrownUnit] = useState<string | undefined>()
  const grownTo = useRef<{ start: number; end: number } | undefined>()
  const applySelection = (range: { start: number; end: number }): void => {
    const t = textRef.current
    if (!t) return
    t.focus({ preventScroll: true })
    t.setSelectionRange(range.start, range.end)
    grownTo.current = range
    setSelection(range)
  }
  const growSelection = (): void => {
    const t = textRef.current
    if (!t) return
    const now = { start: t.selectionStart, end: t.selectionEnd }
    const g = growSelectionStep(expandSelection, t.value, now, growth.current)
    if (g.whole) { setNotice('The whole article is already selected.'); return }
    growth.current = g.stack
    setGrownUnit(g.unit)
    applySelection(g.range)
  }
  const shrinkSelection = (): void => {
    const s = shrinkSelectionStep(growth.current)
    growth.current = s.stack
    if (!s.back) { const t = textRef.current; if (t) applySelection({ start: t.selectionStart, end: t.selectionStart }); setGrownUnit(undefined); return }
    setGrownUnit(s.unit)
    applySelection(s.back.range)
  }
  // Double-click: the sentence, then each larger unit, up to the one just below the whole article, then the sentence again.
  const pressedFrom = useRef<{ start: number; end: number } | undefined>()
  const pressText = (): void => { pressedFrom.current = grownTo.current }
  const doubleClickText = (at: number): void => {
    const t = textRef.current
    if (!t) return
    const d = doubleClickSelectionStep(expandSelection, t.value, at, pressedFrom.current, growth.current)
    pressedFrom.current = undefined
    growth.current = d.stack
    if (!d.range) return
    setGrownUnit(d.unit)
    applySelection(d.range)
  }
  const [repoTick, setRepoTick] = useState(0)
  const [folder, setFolder] = useState<{ reader: FolderReader; files: string[] } | undefined>()
  const folderRef = useRef(folder)
  folderRef.current = folder
  const [candidates, setCandidates] = useState<Record<string, { title: string; url: string; snippet: string }[]>>({})

  /** `on`: the article a field belongs to, which may no longer be the open one. Resolves to `KEEP_DRAFT` when it did not get done. */
  const change = (label: string, work: (id: string, step: Step) => Promise<void>, kind: WorkKind = 'change', on: string | undefined = activeId): Promise<unknown> => {
    if (!on) { sayInChat('Open or create an article first.'); return Promise.resolve(KEEP_DRAFT) }
    const last = workPlan(kind, label).steps.length - 1
    let done = false
    const nested = jobTrace.current !== null
    return run(label, async (step) => {
      step('', 0); await flushDraft(); step('', 1)
      if (!(await service.list()).some((a) => a.id === on)) { await noticeDeleted(); return }
      const before = JSON.stringify(await service.get(on))
      const mark = lineId
      await work(on, step)
      done = true
      // "The article is updated" is only said when it was.
      if (!nested && lineId === mark && !services.modelError?.() && JSON.stringify(await service.get(on)) === before) setNotice(`${label}: done. Nothing in the article changed.`)
      step.quiet('', last); await reload(on)
    }, true, ' The article is updated.', kind).then(() => (done ? undefined : KEEP_DRAFT))
  }

  /** Set when the writer picks another article in the list, as opposed to a job opening one. */
  const switchedByWriter = useRef(false)

  async function select(id: string): Promise<void> {
    // What was typed in the article being left is stored now, not after its pause.
    const left = savedRef.current?.id
    if (left && left !== id && readDraft(textKey(left))) { if (saveTimer.current) clearTimeout(saveTimer.current); enqueue(() => saveText(left)) }
    await noticeDeleted()
    if (!(await service.list()).some((a) => a.id === id)) throw new Error('It was deleted in another tab or window.')
    setActiveId(id)
    await port.setActive(id)
    await reload(id)
  }

  selectRef.current = select

  /** Opening an article as part of the running work (a new or imported one): what is said from here on is about it. */
  const selectForJob = (id: string): Promise<void> => { jobAbout.current = id; return select(id) }

  const articlePorts = { run: (label: string, work: () => Promise<void>, doneNote?: string) => run(label, work, true, doneNote ?? ''), service, refreshList, select: selectForJob }
  const createArticle = (): Promise<void> => createArticleFlow({ ...articlePorts, sayInChat, askName: () => dialogs.ask('Name of the new article?') })

  const renameArticle = (): Promise<void> => renameArticleFlow({
    ...articlePorts, activeId, sayInChat, reload,
    currentName: (id) => { const current = articles.find((a) => a.id === id); return current?.name ?? current?.title ?? '' },
    askName: (initial) => dialogs.ask('New name for this article?', { initial }),
  })

  /** Deletes the open article after a yes: its record, what was typed for it and what was said about it. Then another article is opened, or none. */
  async function deleteArticle(): Promise<void> {
    const id = activeIdRef.current
    if (!id) return
    const current = articles.find((a) => a.id === id)
    const name = (current?.name ?? current?.title) || 'Untitled'
    const working = (): boolean => (jobRef.current !== null && jobAbout.current === id) || (styleReading?.id === id && styleReading.state === 'reading')
    const refuse = (): void => setBannerText({ text: `“${name}” is being worked on, so it was not deleted. Wait for that to finish, or stop it, and delete it then.`, inChat: false })
    if (working()) return refuse()
    if (!(await dialogs.confirm(`Delete “${name}”? Its text, versions, sources, comments, unsaved typing and the chat about it are removed. Other articles stay. This cannot be undone. Export the article first if you want to keep it.`, { yes: 'Delete article', danger: true }))) return
    if (working()) return refuse()
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      await queue.current.catch(() => undefined)
      if (savedRef.current?.id === id) savedRef.current = undefined
      deletedHere.current.add(id)
      await service.deleteArticle(id)
      safeStorage.setItem(DELETED_SIGNAL_KEY, `${id} ${Date.now()}`)
      dropDraft(textKey(id))
      dropDrafts(`write:${id}:`)
      const rest = await service.list()
      const gone = (l: ChatLine): boolean => rest.length === 0 || l.articleId === id || l.undo?.articleId === id
      // What the assistant remembers of the conversation: the answered messages, each with whether its line goes.
      const asked = chat.flatMap((l, i) => {
        if (l.from !== 'you' || l.record) return []
        const next = chat.findIndex((o, j) => j > i && o.from === 'you' && !o.record)
        return chat.slice(i + 1, next < 0 ? undefined : next).some((o) => o.session) ? [{ text: l.text, gone: gone(l) }] : []
      })
      await services.forgetExchanges(rest.length === 0 ? 'all' : asked)
      setChatRaw((c) => c.filter((l) => !gone(l)))
      styleTried.current.delete(id)
      setArticles(rest)
      // The writer may have opened another one while this ran.
      if (activeIdRef.current === id) {
        setNotes([]); setSelection(null); setViewing(null); setShowHistory(false)
        setBundle(undefined); setBox(''); setActiveId(undefined)
        const next = rest[0]
        if (next) await select(next.id)
        else await port.setActive('')
      }
      setBannerText({ text: `“${name}” was deleted.`, inChat: false })
    } catch (e) {
      deletedHere.current.delete(id)
      setBannerText({ text: `“${name}” could not be deleted: ${e instanceof Error ? e.message : String(e)}`, inChat: false })
      await refreshList()
    }
  }

  function onType(value: string): void {
    const prev = draftRef.current
    draftRef.current = value
    lastTyped.current = Date.now()
    if (flash) setFlash(null)
    setDraft(value)
    // The box's own article: while another one is being opened, the box still holds the last one.
    const saved = savedRef.current
    if (!saved) return
    const id = saved.id
    putDraft(textKey(id), { base: readDraft(textKey(id))?.base ?? JSON.stringify(saved.text), value })
    // A version is saved by itself when a sentence is finished, a section started, or the writer moves on to change another sentence.
    const step = autosaveStep(prev, value, sentenceRef.current)
    sentenceRef.current = step.sentenceStart
    if (step.moment) {
      const text = step.moment === 'before' ? prev : value
      enqueue(async () => {
        const note = readDraft(textKey(id))
        const base = note ? (JSON.parse(note.base) as string) : savedRef.current?.id === id ? savedRef.current.text : undefined
        if (await service.autosave(id, text, base)) setVersionsTick((t) => t + 1)
        adopt(id, text, (await service.get(id)).markdown)
      })
    }
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      // Structure only (no model call) unless the writer allowed automatic checks: sections re-anchor, suggestions refresh.
      enqueue(() => saveText(id, { analyze: permsRef.current?.autoCheck === true }).then((o) => { if (o) setBundle(o.bundle); void refreshList() }))
    }, 800)
  }

  /** Puts the cursor at a place in the text and scrolls to it. */
  function jumpTo(start: number): void {
    // On a phone the text is another tab: it has to be on screen before it can be scrolled.
    if (view !== 'text' || (!isWide() && tab !== 'text')) { pendingJump.current = start; setView('text'); if (!isWide()) { setTab('text'); if (document.scrollingElement) document.scrollingElement.scrollTop = 0 } return }
    const ta = textRef.current
    if (!ta) return
    const at = Math.min(start, ta.value.length)
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(at, at)
    setSelection({ start: at, end: at })
    ta.scrollTop = Math.max(0, topOfPosition(ta, at))
  }

  // A section picked in the outline: the outline gives way to the text, at that section.
  useEffect(() => {
    if (view === 'text' && (isWide() || tab === 'text') && pendingJump.current !== null) { const at = pendingJump.current; pendingJump.current = null; jumpTo(at) }
  })

  // ---- delete all data
  async function deleteAllData(): Promise<void> {
    await run('Deleting', async () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      await queue.current.catch(() => undefined)
      savedRef.current = undefined
      for (const a of knownArticles.current) deletedHere.current.add(a.id)
      await chatSaving.current
      await services.deleteAllData()
      safeStorage.setItem(DELETED_SIGNAL_KEY, `all ${Date.now()}`)
      // A page with its own connection forgets it too, and does not copy the chat's again.
      if (connection) forgetConnection()
      forgetScreen('write')
      for (const key of LOCAL_KEYS) safeStorage.removeItem(key)
      chatRead.current = false
      setArticles([]); setActiveId(undefined); setBundle(undefined); setDraft(''); draftRef.current = ''
      setChatRaw([]); setChatInput(''); setNotes([]); setSelection(null); setViewing(null); setVersions([]); setWorking(undefined)
      setPerms(await services.permissions.get()); permsRef.current = undefined
      chatRead.current = true
      setModelTick((n) => n + 1)
      const gone: ChatLine = { id: ++lineId, from: 'aielia', text: 'All your data was deleted.' }
      setChatRaw([gone])
      // The host starts the page afresh, which reads the chat from storage, so the line is put there.
      await chatSaving.current
      await services.store.setSetting(CHAT_LINES_KEY, [gone])
      onDeleted?.()
    })
  }

  // ---- publish, export, import
  const publish = (): Promise<void> => publishFlow<ArticleBundle>({
    activeId, sayInChat, askLabel: () => dialogs.ask('Label for this published version (optional)?'), flushDraft, service, autoModel: () => services.models.auto(),
    run: (label, work, kind) => run(label, work, true, '', kind as WorkKind),
    recheckBeforePublish: () => (permsRef.current ?? perms)?.recheckBeforePublish !== false, folder: () => folderRef.current?.reader,
    setBundle, setNotice: (text) => setNotice(text),
    openItems: openItemsOf,
  })

  const openItemsOf = (b: ArticleBundle): number => { const r = computeReadiness(b.meta); return r.unsourcedFactualClaims + r.staleOrUnsupportedClaims + r.openComments + r.sectionsNeedingReview }

  /** What went out is kept as a frozen version, after the web sources are read again when the setting allows it. */
  async function keepExported(id: string, done: string, told?: (line: string) => void): Promise<void> {
    const line = await keepExportedVersion<ArticleBundle>({
      service, recheck: () => (permsRef.current ?? perms)?.recheckBeforePublish !== false, autoModel: () => services.models.auto(),
      folder: () => folderRef.current?.reader, setBundle, openItems: openItemsOf,
    }, id)
    told?.(line)
    if (!line) { setBannerText({ text: done, inChat: false }); return }
    setNotice(line)
    // The banner holds one message: without this the line above would take the place of what was just said about the file itself.
    setBannerText({ text: `${done} ${line}`.trim(), inChat: false })
  }

  /** Asked for by a click, so it writes the text on screen at once: a browser refuses a clipboard write that waits for something else first. */
  async function copyFormatted(withSources: boolean): Promise<void> {
    const copied = 'The article was copied with its formatting. Paste it where you want it.'
    const markdown = withSources && meta ? markdownWithSources(draft, meta, false) : draft
    try {
      const html = markdownToClipboardHtml(markdown, { title: meta?.title, generator: 'Aielia Write', aiGenerated: true })
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([markdown], { type: 'text/plain' }) })])
      sayInChat(copied)
    } catch {
      sayInChat('The browser did not allow copying. Export a web page or a Word file instead.')
      return
    }
    const id = activeId
    if (!id) return
    let after = ''
    await run('Keeping this version', async () => { await flushDraft(); await keepExported(id, copied, (line) => { after = line }) }, true, '', 'other', false)
    // Said last, so the job's own lines do not take its place.
    setBannerText({ text: `${copied} ${after}`.trim(), inChat: false })
  }
  /** The article laid out for printing, where "Save as PDF" makes the file. Printing at once keeps it within the press that asked. */
  async function printArticle(withSources: boolean): Promise<void> {
    const markdown = withSources && meta ? markdownWithSources(draft, meta, false) : draft
    try {
      await printDocument(markdown, { title: meta?.title })
    } catch {
      sayInChat('The article could not be printed. Export a web page or a Word file instead.')
      return
    }
    const id = activeId
    if (!id) return
    const said = 'The article was sent to print.'
    await run('Keeping this version', async () => { await flushDraft(); await keepExported(id, said) }, true, '', 'other', false)
  }
  const exportArticle = (format: ExportFormat, withSources = false): Promise<void> => {
    if (format === 'copy') return copyFormatted(withSources)
    if (format === 'pdf') return printArticle(withSources)
    let done = ''
    return exportArticleFlow({
    activeId, format, prepare: withSources ? (markdown, as) => (meta ? markdownWithSources(markdown, meta, as === 'markdown') : markdown) : undefined, sayInChat: (text) => { done = text; sayInChat(text) }, run: (label, work) => run(label, work), flushDraft, service, meta: () => bundle?.meta, saveFile: services.saveFile,
    // A browser tab gets a download link.
    download: (name, data, mime) => void saveFile(name, data, mime),
    after: activeId ? () => keepExported(activeId, done) : undefined,
    })
  }

  const importPorts = (): ImportPorts => ({ service, refreshList, select: selectForJob, setNotice,
    // With no key there is no model to read a style with, so the note says what a key adds instead of reporting a failed reading.
    prepareFromText: (id, step, at) => (sample ? Promise.resolve('Add your AI key and Aielia can draft a style sheet from it.') : prepareFromText(id, undefined, step as Step, at)) })
  async function importArticle(file: File): Promise<void> {
    await run('Importing', (step) => (/\.docx$/i.test(file.name) ? importWordFile(file, step) : /\.(pdf|doc|pptx?|pps|ppsx)$/i.test(file.name) ? importExtractedFile(file, step) : importArticleWork(importPorts(), file, step)), true, '', 'import')
  }

  /** The text of a PDF, old Word or PowerPoint file becomes a copy: only the words come over, not styles; a scanned PDF has no words. */
  async function importExtractedFile(file: File, step: Step): Promise<void> {
    const text = await readFileText(file)
    if (!text.trim()) throw new Error(emptyFileLine(file.name))
    await importArticleWork(importPorts(), { name: file.name.replace(/\.[^.]+$/, '.md'), text: async () => text }, step)
  }

  /** A Word file becomes a copy like any other text file, and its reviewers' comments are listed in Issues. */
  async function importWordFile(file: File, step: Step): Promise<void> {
    const { html, comments } = await readWordFile(file)
    const ports = importPorts()
    const added = comments.length === 0 ? '' : ` ${comments.length} reviewer comment${comments.length === 1 ? ' is' : 's are'} in Issues.`
    await importArticleWork({
      ...ports,
      setNotice: (text) => ports.setNotice(`${text}${added}`),
      service: {
        importArticle: (folder) => service.importArticle(folder),
        importPage: (address) => service.importPage(address),
        importTextFile: async (name, text) => {
          const r = await service.importTextFile(name, text)
          if (r.ok && comments.length > 0) await service.addReviewerComments(r.id, comments)
          return r
        },
      },
    }, { name: file.name.replace(/\.docx$/i, '.html'), text: async () => html }, step)
  }

  async function openPage(): Promise<void> {
    const address = await dialogs.ask('Address of the web page to bring in and edit (http:// or https://)?')
    if (!address?.trim()) return
    await run('Reading the page', (step) => openPageWork(importPorts(), address, step), true, '', 'page')
  }

  // ---- history
  const saveVersion = async (): Promise<void> => {
    const label = await dialogs.ask('Name this version (optional)?')
    // Closing the question saves nothing.
    if (label === undefined) return
    change('Saving the version', async (id) => { await service.saveVersion(id, label) })
  }
  const openVersion = (index: number, mode: 'view' | 'compare'): void => openVersionFlow({
    activeId, sayInChat: (text) => { versionNotice.current = text; sayInChat(text) }, run: (label, work) => run(label, work), flushDraft, service,
    show: (v) => setViewing(v as Parameters<typeof setViewing>[0]), showHistory: () => setShowHistory(true),
    // On a phone the text takes the panel's place; on a tablet the panel lies over the text, so it is closed.
    bringTextForward: () => { if (!isWide()) setTab('text'); else if (panelOverlays(document.querySelector('.write__panel'))) setRailOpen(false) },
  }, index, mode)
  const restoreVersion = async (index: number): Promise<void> => {
    if (!(await dialogs.confirm('Restore this version as your working article? The article as it is now is saved first, so nothing is lost.', { yes: 'Restore', title: 'Restore this version?' }))) return
    change('Restoring', async (id) => { await service.restore(id, index); setNotice('Restored. The article as it was before is in History.') })
  }

  // ---- style sheet and links drawn from the text
  /** A first style sheet and the links between sections, drawn from the article's own text with the model for automatic checks; says in one sentence what it found. */
  const prepareFromText = (id: string, model: string = services.models.auto(), step?: Step, at = 1): Promise<string> => prepareFromTextShared<ArticleBundle>({ service, setBundle }, id, model, step, at)
  const prepareFromChat = (): void => prepareFromChatFlow<ArticleBundle>({ ...jobScreen(), service, flushDraft })

  /** Reads the style from the text, filling only the empty lines. */
  const deriveStyle = (): void => deriveStyleFlow({
    activeId, sayInChat, run: (label, work, kind) => run(label, work, true, '', kind as WorkKind), flushDraft, service, autoModel: () => services.models.auto(),
    setStyleReading, setBundle: (b) => setBundle(b), setNotice: (t) => setNotice(t),
  })
  // The style fills in by itself once there is about a page of text (typed, pasted or imported), once for each article.
  const styleTried = useRef<Set<string>>(new Set())
  const [styleReading, setStyleReading] = useState<{ id: string; state: 'reading' | 'failed' | 'idle'; error?: string } | null>(null)
  useEffect(() => {
    if (!activeId || !bundle || styleTried.current.has(activeId) || !shouldDeriveStyle(bundle.meta, bundle.markdown)) return
    styleTried.current.add(activeId)
    const id = activeId
    setStyleReading({ id, state: 'reading' })
    void service.deriveStyleFromText(id, services.models.auto()).then(async (r) => {
      setStyleReading({ id, state: r.reason ? 'failed' : 'idle', error: r.reason })
      if (id === activeIdRef.current) setBundle(await service.get(id))
    }, (e) => setStyleReading({ id, state: 'failed', error: e instanceof Error ? e.message : String(e) }))
  }, [service, services.models, activeId, bundle, setBundle])

  /** The scratchpad is saved quietly as the writer types, without the busy line. */
  // When a job has changed the article, the passage that changed is lit for a moment (not when the writer is the one typing).
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const from = flashFrom.current
    if (from === null || from === draft || Date.now() - lastTyped.current < 1500) return
    flashFrom.current = null
    const r = litRange(from, draft)
    if (!r) return
    setFlash(r)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), 2800)
  }, [draft])

  // The tab title says when work is going on and, if the writer has looked away, when it is done.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const base = titleBase(document.title)
    if (busy) { document.title = busyTitle(base); return () => { document.title = base } }
    return undefined
  }, [busy])
  const wasBusy = useRef(false)
  useEffect(() => {
    if (typeof document === 'undefined') return
    if (busy) { wasBusy.current = true; return }
    if (!wasBusy.current) return
    wasBusy.current = false
    if (!document.hidden) return
    const base = titleBase(document.title)
    document.title = doneTitle(base)
    const back = (): void => { if (!document.hidden) { document.title = base; document.removeEventListener('visibilitychange', back) } }
    document.addEventListener('visibilitychange', back)
  }, [busy])

  const saveScratchpad = (id: string, text: string): Promise<unknown> =>
    service.setScratchpad(id, text).then(
      async () => { if (id === activeIdRef.current) setBundle(await service.get(id)) },
      (err) => { setNotice(String(err)); return KEEP_DRAFT },
    )

  // ---- links
  const removeLink = async (linkId: string, origin: string): Promise<void> => {
    if (origin !== 'proposed' && !(await dialogs.confirm('Remove this link? You confirmed or drew it yourself.', { yes: 'Remove' }))) return
    change('Removing the link', async (id) => { await service.removeDependency(id, linkId) })
  }

  // ---- comments and sources under the text
  const placePorts = () => ({ activeId, selection, chatModel: () => chatModel, setNotice: (t: string) => setNotice(t), service })
  const addSourceAndPlace = (src: { kind: 'web' | 'upload' | 'code' | 'say_so'; address?: string; passage?: string; note?: string }, attach: boolean): Promise<void> => addSourceAndPlaceFlow(placePorts(), src, attach)
  const placeSource = (sid: string, attach: boolean): Promise<void> => placeSourceFlow(placePorts(), sid, attach)

  /**
   * The repository action of the chat menu. A typed GitHub address is listed once now (so a wrong or private address is told at once) and
   * attached; with nothing typed, the repositories already attached are used. Then the claims are checked against them, and only them.
   */
  const repoPorts = (): RepoCheckPorts<NonNullable<ReturnType<typeof parseGithubRepoAddress>>, FolderReader> => ({
    trace, sayInChat, activeId, attachedRepoCount: (id) => service.attachedRepos(id).length,
    parseAddress: (typed) => parseGithubRepoAddress(typed) ?? undefined,
    openRepo: async (spec) => githubRepoReader(spec, { token: services.githubToken, fetchImpl: services.githubFetch }),
    pickFolder: services.pickFolder ? () => services.pickFolder!() : undefined,
    attach: (id, reader) => service.attachRepo(id, reader),
    repoChanged: () => setRepoTick((n) => n + 1),
    showListing: (busyLabel, label) => { setBusy(busyLabel); setProgress({ kind: 'other', label, stage: 0, startedAt: Date.now() }) },
    hideListing: () => { setBusy(null); setProgress(null) },
    clearNotice: () => setNotice(null),
    verify: () => verifyFromChat(true, null),
  })
  const verifyInRepo = (address: string): void => verifyInRepoFlow(repoPorts(), address)
  /** Chooses a repository folder on this computer, attaches it and checks the claims against it. */
  const pickRepoFolderAndVerify = (): void => pickRepoFolderFlow(repoPorts())
  const removeRepo = (name: string): void => removeRepoFlow({ activeId, sayInChat, service, repoChanged: () => setRepoTick((n) => n + 1) }, name)

  const pickFolder = (): void => pickFolderFlow({ run: (label, work) => run(label, work), pickFolder: services.pickFolder, sayInChat, setFolder })
  const useFolderFile = (path: string): void => useFolderFileFlow({ folder, change: (label, work) => change(label, work), service, autoModel: () => services.models.auto(), setNotice: (t) => setNotice(t), placeSource }, path)

  const readSourceNow = (sourceId: string): void => void change('Reading the page', async (id) => {
    const r = await service.readSource(id, sourceId, services.models.auto())
    setNotice(sourceReadNotice(r))
  })

  const addNote = (kind: NoteKind, text: string): void => addNoteFlow({ selection, sayInChat, change: (label, work) => change(label, work), service, setNotice: (t) => setNotice(t), looksLikeLink, addSourceAndPlace }, kind, text)

  // Files dropped with no article open: the article is made first, named after the first file, and the files are added once it is open.
  const pendingDrop = useRef<{ files: File[]; say: boolean } | null>(null)
  const dropFiles = (files: File[], attach: boolean, say = false): void => dropFilesFlow<File, NonNullable<ReturnType<typeof sourceKindForFile>>>({
    activeId, parkDrop: (f, sayIt) => { pendingDrop.current = { files: f, say: sayIt } },
    createArticle: (name) => { void createArticleNamed(articlePorts, name) },
    change: (label, work, kind) => change(label, (id, step) => work(id, step), kind as WorkKind),
    kindForFile: sourceKindForFile, readText: readFileText,
    offerFileVersion: (id, name, text) => service.offerFileVersion(id, name, text, services.models.auto()),
    addSourceAndPlace, addLine, setNotice, chatModel,
  }, files, attach, say)

  useEffect(() => {
    if (!activeId || !pendingDrop.current) return
    const { files, say } = pendingDrop.current
    pendingDrop.current = null
    dropFiles(files, false, say)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when an article opens; dropFiles is the current render's
  }, [activeId])

  // ---- issues in batches
  const resolveCategory = (category: IssueCategory): void => void change('Working on it', async (id) => {
    const r = await service.resolveCategory(id, category, { model: chatModel })
    setNotes([{ category, done: r.done, note: r.note }])
  }, 'resolve')
  const resolveAll = (): void => void change(`Resolving with ${modelLabel(chatModel)}`, async (id, step) => {
    const reports = await service.resolveAll(id, { model: chatModel, onProgress: (done, total, category) => step.quiet(`${category}`, 1, [done, total]), shouldStop: step.stopped })
    setNotes(reports.filter((r) => r.done > 0 || r.note).map((r) => ({ category: r.category, done: r.done, note: r.note })))
  }, 'resolve')

  // ---- chat
  /** What the shared article jobs need of this screen. */
  const jobScreen = () => ({
    activeId, chatModel: () => services.models.chat(), trace, sayInChat, addLine,
    chatRun: (label: string, work: (step: Step) => Promise<void>, kind: string) => chatRun(label, work, kind as WorkKind),
    setBundle: (b: ArticleBundle) => setBundle(b), failureText: (what: string, e: unknown) => failureText(what, e, services.backend), isStopped, modelLabel,
  })
  const verifyText = (r: VerifyReport, meta?: Parameters<typeof summarizeArticleSources>[0]): string =>
    verifyReportText({ entries: r.entries, summary: summarizeVerify(r), sourcesSummary: meta ? summarizeArticleSources(meta) : '' })
  const verifyFromChat = (repoOnly = false, said?: string | null): void => verifyFromChatFlow(
    { ...jobScreen(), flushDraft, service, stepText, entryLine: (e) => claimResultLine(e.outcome, e.quote), reportText: verifyText },
    repoOnly, said,
  )
  /** A check started from the chat, with the model chosen there. The result is said in the chat, with the model's name. */
  const checkFromChat = (announce = true): void => checkFromChatFlow(
    { ...jobScreen(), service: boxService, takeDraft: () => { if (saveTimer.current) clearTimeout(saveTimer.current); return draftRef.current }, factualStatuses: (b) => b.meta.claims.filter((c) => c.kind === 'factual').map((c) => effectiveSourceStatus(c, b.meta.sources)) },
    announce,
  )

  /** Collects the words of a streaming answer and shows them a few times a second, not once for every word. */
  const streamInto = (): { push: (token: string) => void; end: () => void } => createThrottledSink<string>((text) => setProgress((p) => (p ? { ...p, streamed: text } : p)), { start: '', merge: (all, token) => all + token })

  /** Shows text as it arrives in the box of the article it is written for (not stored: the finished text is stored and reloaded when the job ends). */
  const typeInto = (target: () => string | undefined) => (): { push: (text: string) => void; end: () => void } => createThrottledSink<string>((text) => {
    const id = target()
    // Never over something typed: the writer's words stay, and the finished draft is put together with them.
    if (!id || activeIdRef.current !== id || savedRef.current?.id !== id || readDraft(textKey(id))) return
    setWriting(true)
    setDraft(text)
  })

  /** One chat message, the same path whether typed or composed by the Adjust control. `mode` overrides the chat's mode for this message. */
  /**
   * Sends the last message again, as if it had not been sent: it and everything after it (the reply, the status lines) leave the chat, and
   * when a reply came from the conversation with the assistant the last exchange leaves what the assistant remembers too. A change the old
   * reply made to the article is undone first (the version saved before it comes back; the present text is kept in History).
   */
  const resendLast = (): Promise<void> => resendLastTurn<ChatLine>({
    chat, busy: busy !== null, activeId, service, confirm: dialogs.confirm, reload, refreshList, bumpVersions: () => setVersionsTick((t) => t + 1),
    undoLastTurn: () => services.undoLastTurn(), setChat, send: (text, kept, restored) => sendChat(text, undefined, kept, restored),
  })

  /** A message is on its way. The screen shows as busy only after storage has been asked about the article, and a second Enter lands before that. */
  const sending = useRef(false)

  async function sendChat(override?: string, mode?: ChatMode, base?: ChatLine[], textNow?: string): Promise<void> {
    if (sending.current) return
    sending.current = true
    try { await sendNow(override, mode, base, textNow) } finally { sending.current = false }
  }

  async function sendNow(override?: string, mode?: ChatMode, base?: ChatLine[], textNow?: string): Promise<void> {
    // Deleted in another tab: the message was meant for it, so it stays in the box and is not sent.
    if (await noticeDeleted()) return
    // The article this message is about, which the turn itself may change (it can create one and write into it).
    let about = activeId
    await sendChatTurn({
      service: boxService, services, addLine, sayInChat, setChatInput, noteCallFailed: () => { callFailed.current = true }, // A chat turn says its own failures, and a message it could not classify is answered anyway.
      chatRun: (label, work, kind, saysDone) => chatRun(label, work, kind as WorkKind, saysDone, false),
      flushDraft, checkFromChat, verifyFromChat, refreshList, select: (id: string) => { about = id; return selectForJob(id) }, reload, setBundle: (b) => setBundle(b as ArticleBundle),
      showCurrent: () => { setViewing(null); setShowHistory(false); setVersionsTick((t) => t + 1) },
      streamInto, typeInto: typeInto(() => about), describeChange: describeSectionChange, summarizeChange: summarizeSectionChange,
      failureText: (what, e) => failureText(what, e, services.backend),
    }, { draft: draftShown, chatInput, chat, mode: mode ?? effectiveMode, view: view === 'outline' ? 'outline' : 'text', activeId }, { override, mode, base, textNow, nameOpen: NAME_OPEN, nameClose: NAME_CLOSE })
  }

  const effectiveMode: ChatMode = chatMode
  const meta = bundle?.meta
  const readiness = meta ? computeReadiness(meta) : undefined
  // With no key, a file the visitor brought is theirs: it is not called the sample, and the sample's recorded talk is not shown beside it.
  const ownInSample = Boolean(sample && activeId && activeId !== SAMPLE_ARTICLE_ID)
  const chatShown = ownInSample ? chat.filter((l) => !SAMPLE_CHAT_TEXTS.has(l.text)) : chat
  const issues = meta ? issueCount(collectIssues(meta)) : 0
  const ready = Boolean(activeId && bundle && meta)
  // The box under the text lists the issues of the selected text only; the side panel lists the whole article.
  const unit = selection ? unitOfSelection(draft, selection) : undefined
  const unitMeta = meta && unit ? issuesInRange(meta, unit.range) : meta
  const unitIssues = unitMeta && unit ? issueCount(collectIssues(unitMeta)) : 0

  const showIssues = (categories: IssueCategory[]): void => {
    setTab('issues')
    setRailOpen(true)
    setIssueFocus((f) => ({ categories, n: (f?.n ?? 0) + 1 }))
  }
  const unchecked = !meta || !bundle?.markdown.trim() || meta.claimsCheckedText === textFingerprint(bundle.markdown) ? undefined : meta.claimsCheckedText === undefined ? 'never' : 'changed'
  const issuesNode = (m: typeof meta & object, scope?: string): React.JSX.Element => <IssuesPanel
                unchecked={unchecked}
                scope={scope}
                focus={scope === undefined ? issueFocus : undefined}
                estimate={(what) => estimateResolve(what, m, draft.length, { byType: services.spendByType(), records: jobRecords }, { backend: services.backend, model: chatModel })}
                meta={m}
                busy={busy !== null}
                model={chatModel}
                notes={notes}
                onResolve={resolveCategory}
                onResolveAll={resolveAll}
                onClearNotes={() => setNotes([])}
                onAccept={(sid) => change('Applying', async (id) => { const r = await service.acceptSuggestionAndUpdate(id, sid, undefined, { analyze: false }); if (!r.ok) setNotice(r.reason) })}
                onReject={(sid) => change('Saving', async (id) => { await service.rejectSuggestionById(id, sid) })}
                onEditSuggestion={(sid, t) => change('Saving', async (id) => { await service.editSuggestion(id, sid, t) }, 'change', m.id)}
                onCommentState={(cid, st) => change('Saving', async (id) => { await service.setCommentState(id, cid, st) })}
                onEditComment={(cid, t) => change('Saving', async (id) => { await service.editComment(id, cid, { text: t }) }, 'change', m.id)}
                onClearSection={(sid) => change('Saving', async (id) => { await service.setReview(id, sid, 'clean') })}
                onConfirmLink={(lid) => change('Saving', async (id) => { await service.confirmDependency(id, lid) })}
                onRemoveLink={(lid) => change('Saving', async (id) => { await service.removeDependency(id, lid) })}
                onEditCorrection={(cid, t) => change('Saving', async (id) => { await service.editCorrection(id, cid, { note: t }) }, 'change', m.id)}
                onJump={jumpTo}
              />
  const panelOf = (id: string): React.ReactNode => {
    if (id === 'settings') return (
      <SettingsPane showPublish={showPublish} activity={services.activity} activityTick={activityTick} hostName={services.hostName} connection={connection && { value: connection.value, onSave: (c) => { try { connection.onSave(c); sayInChat('The connection is saved.') } catch (e) { sayInChat(`The connection could not be saved: ${e instanceof Error ? e.message : String(e)}`) } }, onForget: () => { try { connection.onForget(); sayInChat('The connection was forgotten.') } catch (e) { sayInChat(`The connection could not be forgotten: ${e instanceof Error ? e.message : String(e)}`) } } }} github={services.setGithubToken ? { token: services.githubToken, onSave: (t) => run('Saving the GitHub token', async () => { await services.setGithubToken?.(t); setModelTick((n) => n + 1); sayInChat(t?.trim() ? 'The GitHub token is saved.' : 'The GitHub token is removed.') }) } : undefined} perms={perms} busy={busy !== null} onDeleteAll={() => void deleteAllData()} autoModel={services.models.auto()} chatModel={chatModel} suggestions={services.models.suggestions} onAutoModel={(m) => void run(`Switching the automatic checks to ${m}`, async () => { await services.models.setAuto(m); setModelTick((t) => t + 1); sayInChat(`Automatic checks now use ${m}.`) })} onSave={(p) => run('Saving the settings', async () => { await services.permissions.set(p); permsRef.current = p; setPerms(p); sayInChat('Settings saved.') })} />
    )
    // Said once, in the panel that is shown.
    if (!ready || !meta) return id === tab ? <p className="write__muted">Create or import an article to use the panels.</p> : null
    switch (id) {
      case 'style': return (
        <StylePanel meta={meta} hasText={bundle.markdown.trim().length > 0} reading={styleReading && styleReading.id === activeId ? styleReading : undefined} busy={busy !== null} onBrief={(b) => change('Saving the brief', async (id) => { await service.setBrief(id, b) }, 'change', meta.id)} onDerive={deriveStyle} />
      )
      case 'ideas': return (
        <IdeasPanel meta={meta} onSave={(text) => saveScratchpad(meta.id, text)} />
      )
      case 'issues': return (
        <>
          <h2 className="write__panehead">Issues</h2>
          {issuesNode(meta)}
        </>
      )
      case 'sources': return (
        <>
          <h2 className="write__panehead">Sources</h2>
          <SourcesPanel
            meta={meta}
            busy={busy !== null}
            onJump={jumpTo}
            onRead={(sourceId) => readSourceNow(sourceId)}
            onAcceptNew={(sourceId) => change('Saving', async (id) => { const r = await service.acceptSourceChange(id, sourceId); if (!r.ok && r.reason) setNotice(r.reason) })}
          />
        </>
      )
      case 'history': return (
        <HistoryPanel articleId={meta.id} versions={versions} working={working} busy={busy !== null} onSave={saveVersion} onView={(i) => openVersion(i, 'view')} onCompare={(i) => openVersion(i, 'compare')} onRestore={restoreVersion} onRename={(i, l) => change('Saving', async (id) => { await service.renameVersion(id, i, l) }, 'change', meta.id)} />
      )
      default: return null
    }
  }

  return (
    <AppShell
      app="write"
      frameClass=""
      builtInApps
      ownDialogs
      keepOnPressAway
      className={`write--doc${dropping ? ' is-dropping' : ''}${progress && !progress.finishing ? ' is-working' : ''}`}
      drag={{
        onDragOver: (e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); setDropping(true) },
        onDragLeave: (e) => { if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false) },
        onDrop: (e) => { setDropping(false); const files = Array.from(e.dataTransfer.files); if (files.length === 0) return; e.preventDefault(); dropFiles(files, false) },
      }}
      // Not saved: the writer stays here and is told why, instead of a press that does nothing.
      appSwitch={appSwitch && ((target) => void flushDraft().then(() => appSwitch(target), (e) => setNotice(saveFailureText(e))))}
      busy={busy !== null}
      badge={<span className="write__badge" title="Early-stage alpha software — expect rough edges and breaking changes.">Alpha</span>}
      headerItems={<>
        <ArticleSwitcher articles={articles} activeId={activeId} onSelect={(id) => void run('Opening the article', async () => { await select(id) }, true, ' It is open.').then(() => { switchedByWriter.current = true })} onRename={() => void renameArticle()} onDelete={() => void deleteArticle()} onNew={() => void createArticle()} onImport={(f) => void importArticle(f)} onOpenPage={services.canReadPages ? () => void openPage() : undefined} />
        <ExportMenu disabled={!activeId || busy !== null} open={meta ? openWork(meta) : []} sources={meta ? citedSourceCount(draft, meta) : 0} claimsUnknown={Boolean(meta && meta.claims.length === 0 && bundle?.markdown.trim() && meta.claimsCheckedText !== textFingerprint(bundle.markdown))} onReview={() => { if (meta) showIssues(collectIssues(meta).map((b) => b.category).filter((c) => c !== 'links' && c !== 'stale')) }} onExport={(format, withSources) => void exportArticle(format, withSources)} />
        {showPublish && <button type="button" className="write__primary" onClick={() => void publish()} disabled={!activeId || busy !== null}>Publish</button>}
      </>}
      spend={<SpendBadge usd={(void spendTick, services.spentUsd())} tokens={(void spendTick, shownTokens(services.spend.snapshot()))} byType={(void spendTick, services.spendByType())} hostName={services.hostName} />}
      notice={<>
        {sample && <SampleNotice onAddKey={sample.onAddKey} own={ownInSample} kept={services.keepsOwn} />}
        {((busy && !(isWide() || tab === 'chat')) || (banner && (!banner.inChat || !(isWide() || tab === 'chat')))) && <p className="write__notice" role="status">{busy && !(isWide() || tab === 'chat') ? `${busy}…` : banner?.text}</p>}
      </>}
      statusLabel="How close the article is to publishable"
      status={readiness && meta ? <StatusCounts readiness={readiness} unchecked={meta.claims.filter((c) => c.kind === 'factual' && effectiveSourceStatus(c, meta.sources) === 'attached').length} hasClaims={meta.claims.length > 0} hasText={Boolean(bundle?.markdown.trim())} checked={Boolean(bundle && meta.claimsCheckedText === textFingerprint(bundle.markdown))} onOpen={showIssues} /> : undefined}
      tabs={SIDE_TABS.map((t) => ({ ...t, icon: RAIL_ICONS[t.id], badge: t.id === 'issues' ? issues : undefined, badgeLabel: `${issues} issues` }))}
      panel={panelOf}
      keepPanels
      mainTab={{ label: 'Text', icon: RAIL_ICONS.text }}
      chatIcon={RAIL_ICONS.chat}
      chatBefore="settings"
      view={{ tab: tab === 'text' ? 'main' : tab, open: railOpen, set: (change) => { if (change.tab !== undefined) setTab(change.tab === 'main' ? 'text' : change.tab as Tab); if (change.open !== undefined) setRailOpen(change.open) } }}
      mainRef={mainRef}
      store={layoutStore}
      splits={{
        panel: { measure: () => widthOf('.write__panel', 340), limits: () => ({ min: 260, max: isDesktop() ? Math.min(640, roomFor(widthOf('.write__pane--chat', 320))) : Math.min(640, Math.round(window.innerWidth * 0.6)) }) },
        chat: { measure: () => widthOf('.write__pane--chat', 320), limits: () => ({ min: 260, max: Math.min(720, roomFor(panelTakesRoom() ? widthOf('.write__panel', 340) : 0)) }) },
      }}
      chatPane={({ shown, onClose }) => (
        <ChatPane
          onClose={onClose}
          lines={chatShown}
          model={chatModel}
          suggestions={services.models.suggestions}
          onModel={(m) => void run(`Switching the chat model to ${m}`, async () => { await services.models.setChat(m); setModelTick((t) => t + 1); sayInChat(`The chat now uses ${m}.`) })}
          input={chatInput}
          onInput={setChatInput}
          mode={effectiveMode}
          onMode={setChatMode}
          editLabel={view === 'outline' ? 'Edit the outline' : 'Edit the article'}
          busy={busy !== null}
          canAct={Boolean(activeId)}
          shown={shown}
          onSend={() => void sendChat()} onResend={() => void resendLast()} onStop={stopWork}
          onAdjust={(m) => { void sendChat(m, effectiveMode === 'edit' ? 'edit' : 'suggest') }}
          onAction={(a: ChatAction) => { if (a === 'check') checkFromChat(); else if (a === 'prepare') prepareFromChat(); else verifyFromChat() }}
          repos={activeId ? (void repoTick, service.attachedRepos(activeId)) : []}
          progress={progress}
          onRepoVerify={verifyInRepo}
          onPickRepoFolder={services.pickFolder ? pickRepoFolderAndVerify : undefined}
          onRemoveRepo={removeRepo}
          onDropFiles={(files) => dropFiles(files, false, true)}
        />
      )}
    >
        {ready && meta ? (
          <>
            <div className="write__viewbar">
            {viewing && (
              <div className="write__seg write__viewtoggle" role="group" aria-label="Which text">
                <button type="button" aria-pressed={!showHistory} className={!showHistory ? 'is-on' : ''} onClick={() => { setShowHistory(false); setViewing(null) }}>Current</button>
                <button type="button" aria-pressed={showHistory} className={showHistory ? 'is-on' : ''} onClick={() => setShowHistory(true)}>History</button>
              </div>
            )}
            <div className="write__seg write__viewtoggle" role="group" aria-label="Show">
              <button type="button" aria-label="Article view" aria-pressed={view === 'text'} className={view === 'text' ? 'is-on' : ''} onClick={() => setView('text')}>Article</button>
              <button type="button" aria-label="Preview view" aria-pressed={view === 'preview'} className={view === 'preview' ? 'is-on' : ''} onClick={() => setView('preview')}>Preview</button>
              <button type="button" aria-label="Outline view" aria-pressed={view === 'outline'} className={view === 'outline' ? 'is-on' : ''} onClick={() => setView('outline')}>Outline</button>
            </div>
            </div>
            {viewing && showHistory && (view === 'outline' ? <VersionOutline viewing={viewing} onRestore={(i) => void restoreVersion(i)} /> : <VersionView viewing={viewing} statusLabel={STATUS_LABEL} onRestore={(i) => void restoreVersion(i)} />)}
            {view === 'outline' && !(viewing && showHistory) && (
              <div className="write__outlineview">
                <OutlinePanel markdown={draft} onOpen={jumpTo} onChange={onType} onSelect={(start) => { setSelection({ start, end: start }); growth.current = []; grownTo.current = undefined; setGrownUnit(undefined) }} />
              </div>
            )}
            {view === 'preview' && !(viewing && showHistory) && <PreviewView markdown={draft} onEdit={jumpTo} />}
            <div className={`write__textview ${view !== 'text' || (viewing && showHistory) ? 'is-hidden' : ''}`}>
            <MarkedText readOnly={writing} flash={flash} textRef={textRef} value={draft} pieces={textPieces(meta, draft)} onChange={onType} onSelection={(r) => { setSelection(r); const g = grownTo.current; if (!g || g.start !== r.start || g.end !== r.end) { growth.current = []; grownTo.current = undefined; setGrownUnit(undefined) } }} onGrow={growSelection} onShrink={shrinkSelection} onPress={pressText} onDoubleClick={doubleClickText} selection={selection} />
            </div>
            {!dockOn && <button type="button" className="write__dockchev write__dockchev--show" aria-label="Show the box under the text" title="Show the box under the text" onClick={toggleDock}>⌃</button>}
            {dockOn && <TextNotes
              issues={unit && unitMeta ? issuesNode(unitMeta, selection ? textUnitAt(draft, selection.start, selection.end)?.quote : undefined) : <p className="write__muted">Click in the text, or highlight some, to see the issues in it. The Issues button at the side lists the whole article.</p>}
              issuesCount={unitIssues}
              links={<LinksPanel meta={meta} sectionId={sectionAt(meta.sections, draft, selection)?.id} onConfirm={(lid) => change('Saving', async (id) => { await service.confirmDependency(id, lid) })} onRemove={removeLink} onAdd={(f, t, k: DependencyKind) => change('Adding the link', async (id) => { const r = await service.addDependency(id, f, t, k); if (!r.ok) setNotice(r.reason) })} />}
              history={<TextHistory markdown={draft} selection={selection} versions={bundle.snapshots.map((x, index) => ({ index, kind: x.kind, label: x.label, at: x.at, markdown: x.markdown }))} />}
              meta={meta}
              markdown={draft}
              selection={selection}
              grownUnit={grownUnit}
              busy={busy !== null}
              model={chatModel}
              onHide={toggleDock}
              height={layout.dock}
              onHeight={(px) => resize('dock', px)}
              onAdd={addNote}
              onFiles={(files) => dropFiles(files, selection !== null)}
              onSaveComments={(c) => change('Saving', async (id) => {
                for (const e of c.edit) await service.editComment(id, e.id, { text: e.text })
                for (const t of c.add) { if (!selection) { setNotice('Select some text in the article to attach a new comment to it.'); break } const r = await service.addComment(id, selection, t); if (!r.ok) setNotice(r.reason) }
                for (const rid of c.remove) await service.deleteComment(id, rid)
              }, 'change', meta.id)}
              onDetach={(claimId, sourceId) => change('Saving', async (id) => { await service.detachSource(id, claimId, sourceId) })}
              onConfirm={(claimId, sourceId) => change('Saving', async (id) => { const link = meta.links.find((l) => l.kind === 'supported_by' && l.from.id === claimId && l.to.id === sourceId); if (link) await service.confirmDependency(id, link.id) })}
              onRead={readSourceNow}
              canSearch={services.canSearch}
              candidates={candidates}
              onFindSources={(claimId) => change('Searching the web', async (id) => {
                const r = await service.findSourceCandidates(id, claimId)
                if (r.status === 'found') {
                  setCandidates((c) => ({ ...c, [claimId]: r.results }))
                  setNotice(r.results.length === 0 ? 'The search found no page for this claim.' : `The search found ${r.results.length === 1 ? '1 page' : `${r.results.length} pages`}, listed under the claim.`)
                } else setNotice(r.reason ?? 'The search could not run.')
              })}
              onUseCandidate={(claimId, url) => change('Reading the page', async (id) => {
                const r = await service.useSourceCandidate(id, claimId, url)
                setCandidates((c) => { const { [claimId]: _gone, ...rest } = c; void _gone; return rest })
                setNotice(!r.ok ? r.reason ?? 'That page could not be used.' : r.read === 'read' || r.read === 'unchanged' ? 'Source added and read. Check the claim against it when you like.' : 'Source added, but the page could not be read here. Paste the passage to check against it.')
              })}
              onDismissCandidates={(claimId) => setCandidates((c) => { const { [claimId]: _gone, ...rest } = c; void _gone; return rest })}
              folder={folder ? { name: folder.reader.name, files: folder.files } : undefined}
              onPickFolder={services.pickFolder ? pickFolder : undefined}
              onUseFolderFile={useFolderFile}
              onCloseFolder={() => setFolder(undefined)}
              onLines={async (sourceId) => {
                const answer = await dialogs.ask('Keep only these lines of the file (for example 40-60). Leave empty to keep all of it.')
                if (answer === undefined) return
                const range = answer.trim() ? parseLineRange(answer) : undefined
                if (answer.trim() && !range) { setNotice('I could not read that as lines. Type a start and an end, like 40-60.'); return }
                change('Keeping those lines', async (id) => { const r = await service.setSourceLines(id, sourceId, range); setNotice(r.ok ? (range ? `Keeping lines ${range.from}–${range.to}. Claims checked on the old text need checking again.` : 'Keeping all of it.') : (r.reason ?? 'That did not work.')) })
              }}
              onAcceptNew={(sourceId) => change('Saving', async (id) => { const r = await service.acceptSourceChange(id, sourceId); if (!r.ok && r.reason) setNotice(r.reason) })}
              onVerify={(claimId) => change(`Looking for a source with ${modelLabel(chatModel)}`, async (id) => { const r = await service.verifyClaims(id, { claimIds: [claimId], model: chatModel }); setNotice(verifyText(r)) })}
              onCheck={(claimId) => change(`Checking with ${modelLabel(chatModel)}`, async (id) => { const r = await service.checkClaim(id, claimId, chatModel); setNotice(r.status === 'checked' ? `Checked with ${chatModel}: ${r.verdict.replace('_', ' ')}. ${r.reason}` : r.status === 'no_sources' ? 'There is no stored passage to check against.' : r.reason) })}
            />}
          </>
        ) : (
          <p className="write__empty">Create an article, or import one, to begin.</p>
        )}
    </AppShell>
  )
}
