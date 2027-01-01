import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, lazy, Suspense, useLayoutEffect } from 'react'
import { safeStorage, startFailure } from './shared-ui/safe-storage'
import { readDraft, useDraft, writeDraft } from './shared-ui/drafts'
import { forgetUnanswered, keepQueued, keepUnanswered, noteRunning, queued, removeUnanswered, unanswered, unqueue } from './unanswered'
import { saveFile } from './save-file'
import { exportText, type TextFormat } from './shared-ui/export-document'
import { conversationDocument } from './conversation-document'
import { appEmailLines } from './composer-commands'
import { rememberUserUrls } from './user-urls'
import { createWebTools } from './web-context'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { AppShell } from './shared-ui/AppShell'
import { ChatPane, type ChatLine } from './shared-ui/ChatPane'
import { applyStoredTheme, applyTheme } from './shared-ui/theme'
import { SpendBadge } from './shared-ui/SpendBadge'
import { ModelPicker } from './shared-ui/ModelPicker'
import { EditableText } from './shared-ui/EditableText'
import { Icon, ICON_PATHS } from './shared-ui/icons'
import { ChatList } from './components/ChatList'
import { ToolServers } from './components/ToolServers'
import { loadToolServers, saveToolServers } from './tool-servers'
import { ProjectEditor, ProjectPicker } from './components/Projects'
import { createProjectStore, fileChat, projectContext, projectOf, removeProject, saveProject, NO_PROJECTS, type Project, type Projects, type ProjectStore } from './projects'
import { AttachmentChips } from './components/Attachments'
import { useReminders, type MakeRoutine } from './components/Reminders'
import { hasReminderRoutine, makeReminderRoutine } from './reminder-routine'
import { attachFiles } from './attach-files'
import { readPicture } from './read-picture'
import { BACK_VIEW, useBackCloses } from './shared-ui/back-layers'
import { DialogProvider, useDialogs } from './shared-ui/dialogs'
import { keepFocus } from './planner/keep-focus'
import { Hint } from './shared-ui/Hint'
import './shared-ui/styles/index.css'
import {
  PersonalAssistant,
  nodeDisplayName,
  classifyError,
  resolveConfig,
  findInvalidNumericSettings,
  withCostEstimate as sharedWithCostEstimate,
  createLlmClient as createSharedLlmClient,
  checkProxyHealth,
  buildAssistantOptions,
  EXPLAIN_COMMANDS,
  unhandledCommandNote,
  presentTurnResult,
  DEFAULT_ESCALATION_REASON,
  parseProjectCommand,
  parseEmailCommand,
  parseUndoActionCommand,
  formatUndoLogListing,
  formatMemoryExport,
  memoryDocumentMarkdown,
  defaultMemoryExportFilename,
  formatSpendCapStatus,
  RAISE_IN_SETTINGS,
  DESKTOP_FEATURES,
  WEB_FEATURES,
  planUndo,
  formatTranscriptMarkdown,
  parseConversationImport,
  parseMemoryImport,
  defaultExportFilename,
  LiveSteeringChannel,
  type AssistantProgress,
  type AssistantToolStep,
  type AssistantConfig,
  type ConfigStore,
  type MemorySummary,
  type DoctorCheck,
  type AssistantTurnResult,
  type DebugLogEntry,
  type TranscriptSearchHit,
  type AskResponse,
  type PlanRecord,
  type PlanDecision,
  type PlanApprovalEdits,
  type GoalGraphState,
  type MemoryWriteMode,
  memoryStatusChecks,
  explainCommand,
  isGoalGraphEnabled,
  isPlanGraphEnabled,
  planToSnapshot,
  suggestedModels,
  CLI_DEFAULT_LABEL,
  composeAttachedMessage,
  parseAttachedMessage,
  type AttachedFile,
  type AttachedPicture,
  type Conversation,
  modelAcceptsImages,
  PictureStore,
  withAttachedImages,
  DocumentStore,
  withAttachedDocuments,
  inlineDocuments,
  keepLongFiles,
  memoryFsBackend,
  shownExternal,
  stripActionRecord,
  type ExternalServer,
  type ExternalToolsContext,
  approvalReasonWithPlan,
} from '@buildaharness/aielia'
import {
  FileSystemAdapter,
  FileSystemExperienceStore,
  IndexedDBAdapter,
  InMemoryReminderStore,
  isFirstRun as sharedIsFirstRun,
  newId,
  defaultModelForBackend,
  needsConnection,
  readFlagPref,
  rememberedId,
  accumulateUsage,
  initialLiveTurn,
  liveTurnReducer,
  resolveEntry,
  removeUndoneEntries,
  restoredEntries,
  enqueueMessage,
  turnEntryFor,
  gatherHealthChecks,
  isReplyEntry,
  loadMemoryPanelData,
  MEMORY_MODE_OPTIONS,
  memoryPanelActions,
  loadDiagnosticsData,
  writeFlagPref,
  type ILLMClient, type MemoryAdapter,
  type TokenUsage,
  answerChatCommand,
  mountChatApp,
  runChatTurn,
  saveChatSettings,
  applyHostAnswer,
  undoLastTurnFlow,
  RUNNING_NOTICE,
  exportTranscriptFlow,
  deleteAllDataFlow,
  openPanelFlow,
  memoryPanelActionFlow,
  submitChatMessage,
  declineApprovalFlow,
  type ChatEntryDraft,
  type CommandAnswer,
  LOCAL_SERVER_DEFAULT_URL,
  chatModeBox,
  chatModeOf,
} from '@buildaharness/runtime'
import { IndexedDbStore } from '@buildaharness/memory/indexeddb'
import { TauriClaudeCliLLMClient } from './tauri-claude-cli-llm-client'
import { tauriExecuteShellCommand } from './tauri-shell-executor'
import { createTauriFetch } from './tauri-http'
import { createTauriActionHost } from './tauri-action-host'
import { chooseWorkspaceDirectory, resolveWorkspaceRoot, syncShellEnabled, syncWriteApprovalOff, type WorkspaceInfo } from './tauri-host-settings'
import { ChatMessageBubble, ExplainBubble } from './components/ChatMessageBubble'
import { explainInputFromEntries } from './explain-input'
import { useCommandList } from './components/CommandList'
import { ApprovalCard } from './components/ApprovalCard'
import { AskQuestionCard } from './components/AskQuestionCard'
import { PlanVizPanel } from './components/PlanVizPanel'
import { PlanApprovalCard } from './components/PlanApprovalCard'
import { EscalationBanner } from './components/EscalationBanner'
import { deleteChatData, deleteStoredKeys } from './delete-chat-data'
import { useServerModels } from './server-models'
import { SettingsScreen } from './components/SettingsScreen'
import { SetupWizard } from './components/SetupWizard'
import { KeyNotice } from './components/KeyNotice'
// Loaded when Write is opened, so the chat does not carry it.
const WriteHost = lazy(() => import('./write/WriteHost'))
// Email is a third lazy screen, loaded the same way.
import { AppOpening } from './shared-ui/AppOpening'
const EmailHost = lazy(() => import('./email/EmailHost'))
import { isKeyMissing, requiresOwnKey } from './key-gate'
import { ChatSample } from './sample/ChatSample'
import { putOffSetup, setupPutOff } from './boot/setup-put-off'
import { sampleComesFirst } from './boot/first-screen'
import { takeComposerFocus, takePendingSend } from './boot/pending'
import { SearchPanel } from './components/SearchPanel'
import { GoalsPanel } from './components/GoalsPanel'
import { MemoryPanel, type MemoryPanelData } from './components/MemoryPanel'
import { NextStepChips } from './components/NextStepChips'
import { BrowserConfigStore } from './browser-config-store'
import { seedChatFromWrite } from './shared-settings'
import { appSwitchHandler, webSwitchUrl } from './app-switch'
import { NEW_APP_SCREENS } from './app-screens'
import { TauriConfigStore } from './tauri-config-store'
import { envOverridesFromImportMetaEnv, llmBackendFromEnvValue, splitBuildDefaults } from './browser-config'
import { applyBrowserLayerSettings } from './layer-env'
import { getAssistantTestHooks } from './assistant-test-hooks'
import { DEMO_USER_MESSAGE, DEMO_APPROVAL_REASON, DEMO_NOTE } from './demo-seed'
import { checkWebSearchReachable, checkClaudeAvailable, checkWorkspaceConfigured, checkDataDirWritable } from './gui-doctor-checks'
import type { ChatEntry } from './types'
import { forgetScreen } from './shared-ui/forget-screen'
import { ScreenVisible } from './shared-ui/screen-visible'

/**
 * Full conversation content (user messages, assistant replies, real tool calls with their
 * actual results) for live debugging — deliberately opt-in and separate from onTrace (see
 * DebugLogEntry's doc comment). On desktop, forwarded through @tauri-apps/plugin-log's `info`
 * to the Rust logger already registered in src-tauri/src/lib.rs (`tauri_plugin_log`, debug
 * builds only) — that's what makes it show up in the terminal running `tauri dev`, not just
 * this webview's own (otherwise invisible from outside) DevTools console. A plain browser tab
 * has no such bridge, so it falls back to console.debug there.
 */
function debugLog(entry: DebugLogEntry): void {
  const line = `[assistant:${entry.kind}] ${entry.content}`
  if (isTauri()) {
    void import('@tauri-apps/plugin-log').then(({ info }) => info(line))
  } else {
    console.debug(line)
  }
}

// Env/build-time vars still win over persisted config — see browser-config.ts and
// config.ts's resolveConfig — so nothing changes for a deployed build that already sets
// VITE_ASSISTANT_PROXY_URL/_TOKEN/_MODEL and never opens Settings.
const { pins: envOverrides, defaults: envDefaults } = splitBuildDefaults(import.meta.env, envOverridesFromImportMetaEnv(import.meta.env))
/** Keys whose build value is only a default: they count as set for the first-run check, but are not pinned in Settings. */
const envDefaultKeys = new Set(Object.keys(envDefaults) as (keyof AssistantConfig)[])

const PLAN_VIZ_OPEN_KEY = 'aielia.planViz.open'
const PLAN_VIZ_FULLSCREEN_KEY = 'aielia.planViz.fullscreen'

const readPlanVizPref = (key: string): boolean => readFlagPref(safeStorage, key)
const writePlanVizPref = (key: string, value: boolean): void => writeFlagPref(safeStorage, key, value)

const SETTINGS_ICON = 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6'

const SESSION_ID_KEY = 'aielia.sessionId'

const rememberedSessionId = (): string => rememberedId(safeStorage, SESSION_ID_KEY)

const SPEND_SCOPE_KEY = 'aielia.spendScope'
const PENDING_DELETE_KEY = 'aielia.pendingDeletes'
/** What spending is counted under, whichever conversation is open. An install that had one conversation keeps its total. */
const spendScope = (): string => {
  const kept = safeStorage.getItem(SPEND_SCOPE_KEY)
  if (kept) return kept
  const first = rememberedSessionId()
  safeStorage.setItem(SPEND_SCOPE_KEY, first)
  return first
}
const rememberSession = (id: string): void => safeStorage.setItem(SESSION_ID_KEY, id)

/** True when the user has never chosen how to reach a model — nothing persisted and nothing pinned by a build-time var. */
const isFirstRun = (persisted: Partial<AssistantConfig>, overriddenKeys: ReadonlySet<keyof AssistantConfig>): boolean =>
  sharedIsFirstRun(persisted, overriddenKeys, ['llmBackend', 'apiKey', 'authToken'], ['llmBackend', 'apiKey', 'authToken', 'proxyUrl'])

/** Picks the platform-appropriate ConfigStore — localStorage in a plain browser, a Tauri-fs-backed JSON file on desktop (same appLocalDataDir already used for transcripts). */
async function createConfigStore(): Promise<ConfigStore> {
  if (!isTauri()) {
    seedChatFromWrite()
    return new BrowserConfigStore()
  }
  const [{ appLocalDataDir }, { createTauriFsBackend }] = await Promise.all([
    import('@tauri-apps/api/path'),
    import('./tauri-fs-backend'),
  ])
  return new TauriConfigStore({ backend: createTauriFsBackend(), baseDir: await appLocalDataDir() })
}

/**
 * Picks the ILLMClient for config.llmBackend — shared by the plain-browser and desktop build
 * paths (buildAssistant / createTauriBackedAssistant below) so both surfaces resolve the same
 * 5 backend values identically instead of the desktop path hardcoding claude-cli as the only
 * option, which it used to (see git history — createTauriBackedAssistant previously always
 * constructed a TauriClaudeCliLLMClient, ignoring config.llmBackend entirely).
 *
 * 'claude-cli' only works on the desktop build (a Tauri Rust command runs `claude -p` on the
 * host) — a plain browser tab has no way to spawn a subprocess at all, so requesting it there
 * degrades to 'proxy' with a console warning rather than throwing an unhandled error the user
 * would just see as "Something went wrong" with no actionable cause.
 *
 * The three direct-API backends (anthropic/openai/openrouter) and the proxy backend make HTTP
 * calls through `fetchImpl`. In a plain browser tab that is the global `fetch` (undefined here).
 * On desktop it is tauri-http.ts's fetch (a request made from Rust): the webview's CSP
 * (`connect-src 'self' ipc:`) blocks the global `fetch` to any remote host, so the desktop app
 * must not use it.
 */
function createLlmClient(config: AssistantConfig, { isDesktop, fetchImpl }: { isDesktop: boolean; fetchImpl?: typeof fetch }): ILLMClient {
  // Test-only injection seam (the internal plan phase B1) — returns null in any
  // production build, so this is byte-identical to the switch below there.
  const testLlmClient = getAssistantTestHooks()?.makeLlmClient
  if (testLlmClient) return testLlmClient(config)
  return createSharedLlmClient(config, {
    fetchImpl,
    claudeCli: () => (isDesktop ? new TauriClaudeCliLLMClient({ fileTools: true }) : undefined),
  })
}

/**
 * PersonalAssistant.create() only defaults storage that isn't already supplied
 * (browser → Dexie), so passing filesystem-backed stores here is what gives the
 * desktop build real persistence instead of the IndexedDB it'd otherwise pick.
 * @tauri-apps/plugin-fs is dynamically imported so a plain (non-Tauri) browser
 * build never has to load it. See the internal plan Phase 3.
 *
 * llmClient now comes from the shared createLlmClient() — desktop can use any of the 5
 * backends, not just claude-cli (see that function's doc comment for why this changed).
 *
 * The workspace folder and the shell setting are held by the Rust side (tauri-host-settings.ts):
 * `config.workspaceRoot` and `config.enableShell` are requests, which it applies after the user's
 * choice in a system dialog, and what it answers is what gets wired here (and reported through
 * `onHost`). Without a chosen folder the workspace is the host's fallback (the monorepo root in a development build, a
 * folder of the app's own in a release). shellTools
 * follows the same enableShell gate the CLI uses (cli.ts). Note: `config.enableWeb`
 * *is* wired here via `createWebTools()` (web-context.ts; see its doc comment for the fetchImpl/dns
 * caveats) — a plain browser tab genuinely reaches Brave over the network, it just fails there
 * with a CORS error today (caught by assistant.ts's tool dispatch and reported to the model as
 * a tool error, not a crash); desktop works end-to-end.
 *
 * fileTools/shellTools deliberately use a *different* FsBackend (createTauriWorkspaceFsBackend)
 * than memory/experienceStore/checkpointStore do (createTauriFsBackend) — the former is
 * workspace-root-scoped via raw Rust std::fs commands, the latter is $APPLOCALDATA-scoped via
 * @tauri-apps/plugin-fs's capability system. Using the $APPLOCALDATA-scoped one against a
 * workspaceRoot path (which is never under $APPLOCALDATA) used to fail every write_file/
 * run_shell_command call with a "forbidden path" error — see tauri-workspace-fs-backend.ts's
 * doc comment for the full story.
 */
/** The reminders of the assistant last built, for the screen to show the due ones. */
let reminders: InMemoryReminderStore | undefined
const keepReminderStore = (store: InMemoryReminderStore): InMemoryReminderStore => (reminders = store)

/**
 * The tool servers the person added, as the assistant takes them; undefined with none, so nothing changes for anyone who added none. A call
 * waiting for its yes is kept where the other staged actions of this build are. The Claude command line takes no outside tools.
 */
function externalTools(config: AssistantConfig, where: Pick<ExternalToolsContext, 'backend' | 'workspaceRoot' | 'fetch'>): ExternalToolsContext | undefined {
  const servers = config.llmBackend === 'claude-cli' ? [] : loadToolServers()
  // Given even with no server left, so a call still waiting for a yes can be answered (and is not made).
  return { servers, ...where }
}

/** How a tool server is reached: on desktop from Rust (the webview may not), following no redirect. */
async function toolServerFetch(): Promise<typeof fetch | undefined> {
  if (!isTauri()) return undefined
  const viaHost = createTauriFetch()
  return (input, init) => viaHost(input, { ...init, maxRedirections: 0 } as RequestInit)
}

/** The projects of the chats, and the one the chat on screen is in: what its turns are told about. */
let projectStore: ProjectStore | undefined
let openProject: Project | undefined
const openProjectContext = async (): Promise<string> => projectContext(openProject)
/** A project's files go into the prompt: web requests of that chat then wait for a yes. */
const openProjectHoldsFiles = (): boolean => (openProject?.files.length ?? 0) > 0

/** The pictures and long files attached to messages, kept beside the chats of the assistant last built. */
let pictureStore: PictureStore | undefined
let documentStore: DocumentStore | undefined

/**
 * `client`, sending along the matching passages of attached long files, and the attached pictures when the chosen model reads them; a model
 * that does not is given only their names. Both are kept in the same store.
 */
function sendingAttachments(client: ILLMClient, config: AssistantConfig, memory: MemoryAdapter): ILLMClient {
  pictureStore = new PictureStore(memory)
  documentStore = new DocumentStore(memory)
  const sending = withAttachedDocuments(client, documentStore)
  return modelAcceptsImages(config.llmBackend, config.model) ? withAttachedImages(sending, pictureStore) : sending
}

interface DesktopHost {
  workspace: WorkspaceInfo
  /** The settings have shell commands on and the user did not allow it. */
  shellDeclined: boolean
}

async function createTauriBackedAssistant(requested: AssistantConfig, onHost?: (host: DesktopHost) => void): Promise<PersonalAssistant> {
  const [{ appLocalDataDir }, { createTauriFsBackend }, { createTauriWorkspaceFsBackend }] = await Promise.all([
    import('@tauri-apps/api/path'),
    import('./tauri-fs-backend'),
    import('./tauri-workspace-fs-backend'),
  ])
  const baseDir = await appLocalDataDir()
  const backend = createTauriFsBackend()
  const workspace = await resolveWorkspaceRoot(requested.workspaceRoot)
  const enableShell = await syncShellEnabled(requested.enableShell)
  await syncWriteApprovalOff(requested.dangerouslySkipPermissions)
  onHost?.({ workspace, shellDeclined: requested.enableShell && !enableShell })
  const config = { ...requested, enableShell }
  const workspaceRoot = workspace.root
  // Approval is the host's: it keeps each staged action and carries it out by id after its own confirmation (tauri-action-host.ts).
  const workspaceBackend = { ...createTauriWorkspaceFsBackend(), actionHost: createTauriActionHost({ shellTimeoutMs: config.shellTimeoutMs }) }
  // The webview's CSP blocks the global fetch to remote hosts, so LLM calls are made by the Rust side, which also adds the saved key.
  const modelFetch = createTauriFetch({ modelEndpoint: true })

  projectStore = createProjectStore(new FileSystemAdapter({ backend, baseDir, namespace: 'projects' }))
  const external = externalTools(config, { backend: workspaceBackend, workspaceRoot, fetch: await toolServerFetch() })

  return PersonalAssistant.create(
    { spendScope: spendScope(), reminderClock: () => new Date(), appContext: openProjectContext, appContextHoldsFiles: openProjectHoldsFiles, externalTools: external, ...buildAssistantOptions(config, {
      llmClient: sendingAttachments(createLlmClient(config, { isDesktop: true, fetchImpl: modelFetch }), config, new FileSystemAdapter({ backend, baseDir, namespace: 'pictures' })),
      workspaceRoot,
      features: DESKTOP_FEATURES,
      memory: new FileSystemAdapter({ backend, baseDir, namespace: 'transcripts' }),
      memoryStore: () => new IndexedDbStore('personal-assistant-memory'),
      experienceStore: await FileSystemExperienceStore.create({ backend, baseDir, namespace: 'experience' }),
      checkpointStore: new FileSystemAdapter({ backend, baseDir, namespace: 'checkpoints' }),
      // The same folder name the terminal app uses, under this app's data folder.
      reminderStore: keepReminderStore(new InMemoryReminderStore(new FileSystemAdapter({ backend, baseDir, namespace: 'reminders' }))),
      fileTools: { backend: workspaceBackend, workspaceRoot },
      webTools: config.enableWeb ? await createWebTools(config, true) : undefined,
      shellTools: config.enableShell
        ? { backend: workspaceBackend, workspaceRoot, timeoutMs: config.shellTimeoutMs, executeCommand: tauriExecuteShellCommand }
        : undefined,
      onDebugLog: debugLog,
    }) },
  )
}

async function buildAssistant(config: AssistantConfig, onHost?: (host: DesktopHost) => void): Promise<PersonalAssistant> {
  if (isTauri()) return createTauriBackedAssistant(config, onHost)
  // Test-only (phase B1): an injected in-memory FsBackend so the tool loop actually runs in a
  // plain-browser E2E turn. `getAssistantTestHooks()` is null in any production build.
  const testFsBackend = getAssistantTestHooks()?.makeFsBackend
  projectStore = createProjectStore(new IndexedDBAdapter({ namespace: 'personal-assistant-projects' }))
  const testBackend = testFsBackend?.()
  return PersonalAssistant.create({
    appContext: openProjectContext,
    appContextHoldsFiles: openProjectHoldsFiles,
    externalTools: externalTools(config, testBackend
      ? { backend: testBackend, workspaceRoot: '/workspace' }
      : { backend: memoryFsBackend(new IndexedDBAdapter({ namespace: 'personal-assistant-external' })), workspaceRoot: '/tool-calls' }),
    // With web search off there is no other tool here, and reminders must still be settable.
    offerReminderTools: true,
    spendScope: spendScope(),
    reminderClock: () => new Date(),
    ...buildAssistantOptions(config, {
      llmClient: sendingAttachments(createLlmClient(config, { isDesktop: false }), config, new IndexedDBAdapter({ namespace: 'personal-assistant-images' })),
      features: WEB_FEATURES,
      memoryStore: () => new IndexedDbStore('personal-assistant-memory'),
      // Kept in this browser, so a reminder is still there after a reload.
      reminderStore: keepReminderStore(new InMemoryReminderStore(new IndexedDBAdapter({ namespace: 'personal-assistant-reminders' }))),
      // No fileTools/shellTools in a plain browser build (no filesystem/process access at all); the test hook injects an in-memory backend.
      fileTools: testBackend ? { backend: testBackend, workspaceRoot: '/workspace' } : undefined,
      webTools: config.enableWeb ? await createWebTools(config, false) : undefined,
      onDebugLog: debugLog,
    }),
  })
}

/** A kept message as the screen shows it: an outside tool's answer as a code block. */
function storedEntry(kind: 'user' | 'assistant', content: string): ChatEntry {
  return kind === 'assistant' ? { id: newId(), kind, content: shownExternal(stripActionRecord(content)), restored: true } : { id: newId(), kind, content }
}

/** The CLI refuses to start on a spend limit that is not a positive number (it would never be reached); the apps do the same. Returns the message, or undefined when the limits are usable. */
function spendLimitProblem(config: AssistantConfig): string | undefined {
  const problems = findInvalidNumericSettings(config, 'vite', ['sessionCostLimitUsd', 'sessionCallLimit'])
  return problems.length > 0 ? `${problems.join(' ')} Fix it under Settings → Limits (empty means no limit).` : undefined
}

const CHAT_MODE_KEY = 'aielia.chat-mode'
const CHAT_MODES = chatModeBox(
  { auto: 'Auto', answer: 'Just answer' },
  { auto: 'Auto: read from your message. A message that asks for a change (a reminder, a file) makes it; a file or command still waits for your approval.', answer: 'Only answers: no reminder is set and nothing is changed.' },
)
function readChatMode(): 'auto' | 'answer' {
  return safeStorage.getItem(CHAT_MODE_KEY) === 'answer' ? 'answer' : 'auto'
}
function keepChatMode(mode: 'auto' | 'answer'): void {
  safeStorage.setItem(CHAT_MODE_KEY, mode)
}

const COMPOSER_KEY = 'composer:chat'

/** The words of the fact a memory list's number stands for, to name it in a question. */
const factText = (facts: readonly { text: string }[] | undefined, selector: string): string => facts?.[Number(selector) - 1]?.text ?? 'this fact'

const SHELL_DECLINED = 'You declined shell commands in the system dialog, so they stay off.'

export function App(): React.JSX.Element {
  // The in-page questions (the desktop webview's window.confirm cannot be relied on), styled as on the other screens.
  return <DialogProvider><ChatApp /></DialogProvider>
}

function ChatApp(): React.JSX.Element {
  const dialogs = useDialogs()
  const [entries, setEntries] = useState<ChatEntry[]>([])
  // First-load risk-gate illustration for the hosted browser trial — shown only in a plain
  // browser tab (never the desktop build) and only until the visitor sends their own first
  // message or starts a new chat. Kept separate from `entries` so Export/Undo stay disabled
  // and its card never collides with a real approval card. See demo-seed.ts.
  const [showDemo, setShowDemo] = useState<boolean>(() => !isTauri())
  // The message being typed: kept outside the screen, so leaving it, a reload or a close does not lose it.
  const { value: input } = useDraft(COMPOSER_KEY, '')
  const setInput = useCallback((next: string | ((current: string) => string)): void => {
    writeDraft(COMPOSER_KEY, typeof next === 'function' ? next(readDraft<string>(COMPOSER_KEY)?.value ?? '') : next, '')
  }, [])
  // Files waiting to be sent with the next message, and what could not be taken.
  const [files, setFiles] = useState<AttachedFile[]>([])
  // The same box as in Write and Plan: whether a message may change something (a reminder, a file) or is only answered.
  const [chatMode, setChatMode] = useState<'auto' | 'answer'>(() => readChatMode())
  const [pictures, setPictures] = useState<AttachedPicture[]>([])
  const [fileNotes, setFileNotes] = useState<string[]>([])
  const [reading, setReading] = useState(false)
  const filePickerRef = useRef<HTMLInputElement>(null)
  // Set while the latest message is being changed: sending replaces it and its reply.
  const [editing, setEditing] = useState(false)
  // A short confirmation after Undo (the removed exchange just vanishes from the screen, which read as "nothing happened"); clears itself.
  const [undoNotice, setUndoNotice] = useState<string | null>(null)
  // Said when the person turns down "Allow shell commands": the setting goes back off, which would otherwise look like nothing happened.
  const [shellNotice, setShellNotice] = useState<string | null>(null)
  const [appVersion, setAppVersion] = useState<string | undefined>(undefined)
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceInfo | undefined>(undefined)
  const [live, dispatchLive] = useReducer(liveTurnReducer<AssistantProgress, AssistantToolStep>, undefined, initialLiveTurn<AssistantProgress, AssistantToolStep>)
  const { busy, progress, streamingText, liveToolSteps, stoppable, startedAt: turnStartedAt } = live
  // Messages sent mid-turn (goal-graph steering). They show below the live reply, and join the transcript only once the turn's reply has been added, so they never appear above the reply they were sent during.
  const [queuedUserMessages, setQueuedUserMessages] = useState<{ id: string; content: string }[]>([])
  const queuedUserMessagesRef = useRef<{ id: string; content: string }[]>([])
  // Stop: the running turn's controller (cleared when it ends). `stoppable` is false while resuming a staged action,
  // because that applies something the user already approved and must not be half-done.
  const turnAbortRef = useRef<AbortController | null>(null)
  // Stop pressed by keyboard: the message box takes the keyboard once it is usable again.
  const toComposer = useRef(false)
  // Settings saved while a turn runs wait here and are applied the moment it ends (rebuilding the assistant mid-turn would pull it out from under the turn).
  const queuedSettingsRef = useRef<Partial<AssistantConfig> | null>(null)
  const [view, setView] = useState<'chat' | 'write' | 'email' | 'plan' | 'routines'>('chat')
  // Once Write is open it is kept, hidden, while another app is shown: what it is writing, its chat and where the person was stay.
  const [writeKept, setWriteKept] = useState(false)
  // The side panel the frame is asked to show (a new object asks again), and whether its Chats list shows the search instead.
  const [goTo, setGoTo] = useState<{ tab: string; focus?: string; back?: boolean } | undefined>(undefined)
  const [searching, setSearching] = useState(false)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [toolServers, setToolServers] = useState<ExternalServer[]>(() => loadToolServers())
  const [projects, setProjects] = useState<Projects>(NO_PROJECTS)
  // Which project's chats are listed ('' for all), and the one being made or changed.
  const [shownProject, setShownProject] = useState('')
  const [editedProject, setEditedProject] = useState<Project | undefined>(undefined)
  const [spend, setSpend] = useState<{ usd: number; tokens: number; calls: number }>({ usd: 0, tokens: 0, calls: 0 })
  // First-launch setup wizard: true once the config load finds nothing configured (no persisted
  // backend/key and nothing pinned by a build-time var, so hosted/self-hosted builds skip it).
  const [needsSetup, setNeedsSetup] = useState(false)
  // The setup asked for from the chat is closed by Back; the one a first visit opens on is where the person arrived, so Back leaves.
  const [setupAsked, setSetupAsked] = useState(false)
  const askSetup = (): void => { setSample(false); setSetupAsked(true); setNeedsSetup(true) }
  // The recorded sample: what a hosted visit with no key opens on, and what `?sample` or the key notice opens.
  const [sample, setSample] = useState(() => !isTauri() && (new URLSearchParams(window.location.search).has('sample') || sampleComesFirst(import.meta.env)))
  useBackCloses(needsSetup && setupAsked, () => setNeedsSetup(false))
  // Optimistic default so Settings is usable immediately — refreshed to the real persisted
  // value once createConfigStore().load() resolves, a moment later (see the mount effect).
  // Build-time overrides, plus (desktop only) ASSISTANT_LLM_BACKEND once the mount effect has read it from the host process.
  const envOverridesRef = useRef<Partial<AssistantConfig>>(envOverrides)
  const initialResolved = resolveConfig(envDefaults, envOverrides)
  const [config, setConfig] = useState<AssistantConfig>(initialResolved.config)
  // A server of your own says which models it has; the providers' lists are built in.
  const localModels = useServerModels(config.llmBackend === 'local' ? config.localUrl ?? LOCAL_SERVER_DEFAULT_URL : undefined)
  useEffect(() => {
    if (!isTauri()) return
    let stop: (() => void) | undefined
    let gone = false
    import('./routines/background')
      .then((m) => m.startDesktopRoutinesBackground(config))
      .then((s) => { if (gone) s(); else stop = s })
      .catch((error) => console.error('routines:', error))
    return () => { gone = true; stop?.() }
  }, [config])
  const [overriddenKeys, setOverriddenKeys] = useState<ReadonlySet<keyof AssistantConfig>>(initialResolved.overriddenKeys)
  // Phase 8 of plans/hierarchical_goal_tree_and_steering_plan.html — now derived from the same
  // resolved AssistantConfig every other flag reads (env override > persisted > default), so
  // `/config set goalGraphMode enabled` (via SettingsScreen) takes effect without a rebuild, same
  // as oneLoopMode/askMode/planMode. Before this phase this was a module-level constant read
  // straight off import.meta.env (Phase 3's deliberate S0 shape — see goal-graph-flag.ts's doc
  // comment). Default OFF: the composer/Send button stay disabled while busy, byte-identical to
  // today (INV-43).
  useEffect(() => {
    if (busy || !toComposer.current) return
    toComposer.current = false
    composerRef.current?.focus()
  }, [busy])
  const goalGraphModeEnabled = isGoalGraphEnabled(config.goalGraphMode)
  // Read from the page's store until the settings are loaded, so the default does not wipe the saved theme for a moment.
  const themeKnown = useRef(false)
  useEffect(() => {
    if (config.theme === undefined && !themeKnown.current) applyStoredTheme()
    else { themeKnown.current = true; applyTheme(config.theme) }
  }, [config.theme])
  // Hosted /chat only (VITE_ASSISTANT_REQUIRE_KEY): until the visitor adds their own key, steer them to add it
  // instead of letting a message go to a model that can't answer. False on every other build.
  const keyMissing = isKeyMissing(requiresOwnKey(import.meta.env), isTauri(), config)
  // P4 of plans/plan_visualization_plan.html — read-only plan graph drawer. Default OFF: no button, no
  // panel, no asset loaded (the viewer is imported lazily by PlanVizPanel, which only mounts when open).
  const planGraphModeEnabled = isPlanGraphEnabled(config.planGraphMode)
  const [planVizOpen, setPlanVizOpen] = useState(() => readPlanVizPref(PLAN_VIZ_OPEN_KEY))
  const [planVizFullscreen, setPlanVizFullscreen] = useState(() => readPlanVizPref(PLAN_VIZ_FULLSCREEN_KEY))
  // Whole plan/goal-graph record as of the last completed turn, and the live per-task statuses of the turn in flight.
  const [planGraphSource, setPlanGraphSource] = useState<Awaited<ReturnType<PersonalAssistant['getPlanGraph']>>>(null)
  const [livePlanTasks, setLivePlanTasks] = useState<NonNullable<AssistantProgress['planTasks']>>([])
  const planSnapshot = useMemo(
    () => (planGraphModeEnabled && planGraphSource ? planToSnapshot(planGraphSource, livePlanTasks).snapshot : null),
    [planGraphModeEnabled, planGraphSource, livePlanTasks],
  )
  // T7: true for one Settings-screen render right after TauriConfigStore.load() has just
  // migrated a pre-existing plaintext apiKey into the OS keychain — see that class's
  // consumeMigrationNotice() doc comment. Always false on a plain-browser build (BrowserConfigStore
  // has no such migration, apiKey stays in localStorage there).
  const [apiKeyMigrationNotice, setApiKeyMigrationNotice] = useState(false)
  // GUI equivalents of the CLI's /cost, /memory, /doctor, and /status (transcript length) —
  // populated on demand (usage as each turn completes; memory/health/transcript length when
  // Settings opens) rather than kept live at all times, the same "compute when asked for"
  // spirit the CLI commands have.
  const [lastTurnUsage, setLastTurnUsage] = useState<TokenUsage | undefined>(undefined)
  const [sessionUsage, setSessionUsage] = useState<TokenUsage | undefined>(undefined)
  const [memorySummary, setMemorySummary] = useState<MemorySummary | null>(null)
  const [healthChecks, setHealthChecks] = useState<DoctorCheck[] | null>(null)
  const [spendCapLine, setSpendCapLine] = useState<string | undefined>(undefined)
  // M6 — the Memory panel's data (GUI counterpart of the CLI's /memory family); null = still loading. Reloaded after every action so it never shows a stale queue.
  const [memoryPanelData, setMemoryPanelData] = useState<MemoryPanelData | null>(null)
  const [memoryPanelMessage, setMemoryPanelMessage] = useState<string | null>(null)
  const [memoryPanelBusy, setMemoryPanelBusy] = useState(false)
  const [transcriptLength, setTranscriptLength] = useState(0)
  // Phase 3.2 of the harness layer activation plan: a persistent strip above the composer,
  // visible only while a durable plan is actually driving the session — set from each turn's
  // planStatus (present whenever a plan drove that turn, including a Phase-4 pause), cleared
  // once a turn completes with no plan behind it (finished/abandoned).
  const [activePlanStatus, setActivePlanStatus] = useState<AssistantTurnResult['planStatus']>(undefined)
  // P7 of the internal plan — the persistent plan-mode banner/input
  // relabeling needs to know the session's raw plan `mode` (drafting/awaiting_approval), which
  // a turn's own `planStatus`/`planApproval` fields don't reliably distinguish (a drafting
  // reply's `planStatus` looks the same shape as an executing plan's). Refreshed after every
  // turn via `assistant.getPlanState()` rather than derived from the turn result alone.
  const [planState, setPlanState] = useState<PlanRecord | null>(null)
  // Phase 7 of plans/hierarchical_goal_tree_and_steering_plan.html (R5, "Visibility") — populated
  // when the Goals panel opens (see handleOpenGoals), same "compute when asked for" convention
  // memorySummary/healthChecks above follow. `null` means "still loading", distinct from an
  // empty-but-loaded graph (state.threads.length === 0).
  const [goalGraphState, setGoalGraphState] = useState<GoalGraphState | null>(null)
  const assistantRef = useRef<PersonalAssistant | null>(null)
  /** The project the assistant was built with: the `/project` setting, else the desktop app's workspace folder. A turn outside a chat project goes back to it. */
  const defaultProjectRef = useRef<string>()
  const keepAssistant = (assistant: PersonalAssistant): void => {
    assistantRef.current = assistant
    defaultProjectRef.current = assistant.getActiveProject?.()
  }
  const configStoreRef = useRef<ConfigStore | null>(null)
  // Why there is no assistant when a saved spend limit is unusable (see spendLimitProblem).
  const configProblemRef = useRef<string | undefined>(undefined)
  // Message-level approvals declined while a turn was running: recorded when it ends, so the pair never lands inside that turn's own messages.
  const pendingDeclinesRef = useRef<{ message: string; reason: string }[]>([])
  const [layerPins, setLayerPins] = useState<ReadonlySet<string>>(new Set())
  // One conversation per install: the id is remembered so a reload (or reopening the app) shows the chat again instead of starting a new, empty one. "New chat" clears this session's data, it does not need a new id.
  const sessionIdRef = useRef(rememberedSessionId())
  const [currentId, setCurrentId] = useState(sessionIdRef.current)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  // R1 (mid-task steering) — one channel per session (the CLI keeps its own in cli.ts: each surface owns its
  // channel, the logic that drains it is in assistant.turn()). A ref, not state: enqueue()/poll() mutate it directly and nothing here needs
  // a re-render when its contents change (submitMessage already re-renders via setEntries).
  const steeringChannelRef = useRef(new LiveSteeringChannel())

  /**
   * claude-cli (via TauriClaudeCliLLMClient, desktop-only) is the only backend that returns a
   * real dollar cost — every other backend (proxy, and now anthropic/openai/openrouter, which
   * work identically on both browser and desktop — see createLlmClient) gets the same
   * static-table estimate the CLI's /cost uses instead. Used to be gated on isTauri() alone,
   * back when desktop could only ever be running claude-cli; that's no longer true.
   */
  function priceUsage(usage: TokenUsage): TokenUsage {
    return sharedWithCostEstimate(usage, { backend: config.llmBackend, model: config.model })
  }

  /** Runs the platform-appropriate health checks — proxy reachability in a plain browser, claude/workspace/data-dir on desktop (see gui-doctor-checks.ts). */
  async function runHealthChecks(): Promise<DoctorCheck[]> {
    // M6: the same pure memory checks the CLI's /doctor shows (store vs budget, pending, last consolidation, audit log).
    return gatherHealthChecks<DoctorCheck>({
      isDesktop: isTauri(),
      memory: async () => (assistantRef.current ? memoryStatusChecks(await assistantRef.current.getMemoryStatus(sessionIdRef.current)) : []),
      browser: async () => {
        const checks = [await checkProxyHealth(config.proxyUrl)]
        if (config.enableWeb && config.webBackend === 'proxy') checks.push(await checkWebSearchReachable(config.proxyUrl, config.authToken))
        return checks
      },
      desktop: async () => {
        const [{ appLocalDataDir }, { createTauriFsBackend }] = await Promise.all([import('@tauri-apps/api/path'), import('./tauri-fs-backend')])
        const baseDir = await appLocalDataDir()
        const backend = createTauriFsBackend()
        return Promise.all([checkClaudeAvailable(), Promise.resolve(checkWorkspaceConfigured(activeWorkspace?.root)), checkDataDirWritable(backend, baseDir)])
      },
    })
  }

  /** Populates the Diagnostics section's data — called when Settings opens, not kept live, since Settings and the chat view are mutually exclusive (no risk of it going stale while both are visible). */
  async function loadDiagnostics(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    const data = await loadDiagnosticsData(assistant, sessionIdRef.current, runHealthChecks, (spend) => formatSpendCapStatus(spend, { sessionCostLimitUsd: config.sessionCostLimitUsd, sessionCallLimit: config.sessionCallLimit }))
    setSpendCapLine(data.spendCapLine)
    setMemorySummary(data.summary)
    setTranscriptLength(data.transcriptLength)
    setHealthChecks(data.healthChecks)
  }

  async function loadMemoryPanel(): Promise<void> {
    const assistant = assistantRef.current
    if (assistant) setMemoryPanelData(await loadMemoryPanelData(assistant, sessionIdRef.current))
  }

  const session = { assistant: () => assistantRef.current, sessionId: () => sessionIdRef.current }

  const handleOpenMemory = (): Promise<void> =>
    openPanelFlow({ ...session, show: () => showPanel('memory'), loading: () => { setMemoryPanelData(null); setMemoryPanelMessage(null) }, set: setMemoryPanelData, load: loadMemoryPanelData }).catch((error) => { closePanel(); couldNot('read the memory')(error) })

  /** Runs one Memory-panel action against the shared PersonalAssistant method (no logic of its own), shows its result line, then reloads the lists. */
  const runMemoryAction = (action: (assistant: PersonalAssistant) => Promise<string>): Promise<void> =>
    memoryPanelActionFlow({ assistant: session.assistant, busy: setMemoryPanelBusy, message: setMemoryPanelMessage, reload: loadMemoryPanel }, action).catch((error: unknown) => {
      console.error('[memory action]', error)
      setMemoryPanelMessage(`That did not work. ${classifyError(error, config.llmBackend).message}`)
    })

  const memoryActions = (a: PersonalAssistant) => memoryPanelActions<Awaited<ReturnType<PersonalAssistant['exportMemory']>>, MemoryWriteMode>(a, () => sessionIdRef.current)
  const keepMemoryMode = async (mode: MemoryWriteMode): Promise<void> => {
    await configStoreRef.current?.save({ memoryWriteMode: mode })
    setConfig((prev) => ({ ...prev, memoryWriteMode: mode }))
  }
  const saveMemoryExport = (format: 'json' | TextFormat) => (data: Parameters<typeof formatMemoryExport>[0]): void => {
    const saved = format === 'json'
      ? saveFile(defaultMemoryExportFilename(), formatMemoryExport(data), 'application/json')
      : exportText(format, memoryDocumentMarkdown(data), { title: 'What Aielia remembers', generator: 'Aielia' })
    saved.then(
      (done) => { if (!done) setMemoryPanelMessage('Not saved.') },
      (error: unknown) => setMemoryPanelMessage(`The memory could not be saved: ${error instanceof Error ? error.message : String(error)}`))
  }

  /** A removal is asked about first: one press must not take away what Aielia knows. */
  async function askThen(question: string, yes: string, danger: boolean, action: (assistant: PersonalAssistant) => Promise<string>): Promise<void> {
    if (await dialogs.confirm(question, { yes, danger, ...(danger ? { title: `${yes}?` } : {}) })) await runMemoryAction(action)
  }

  /** A memory export brought back: what is in the file is shown and asked about before anything is kept. */
  async function handleImportMemory(file: File): Promise<void> {
    const read = parseMemoryImport(await file.text())
    if (!read.ok) { setMemoryPanelMessage(read.reason); return }
    const { facts, pending, reminders } = read.data
    const lines = [...facts.map((f) => f.text), ...reminders.map((r) => `Reminder: ${r.rawText}`)]
    if (lines.length + pending.length === 0) { setMemoryPanelMessage('There is nothing in that file to import.'); return }
    const shown = [...lines.slice(0, 8).map((l) => `• ${l}`), ...(lines.length > 8 ? [`…and ${lines.length - 8} more`] : [])]
    const waiting = pending.length > 0 ? [`${pending.length} waiting for your confirmation will wait again.`] : []
    const question = [`Import from “${file.name}”? Aielia will use this as things you told it.`, ...shown, ...waiting].join('\n')
    if (!(await dialogs.confirm(question, { yes: 'Import', title: 'Import memory' }))) return
    await runMemoryAction(async (a) => {
      const done = await a.importMemory(read.data)
      if (done.status === 'blocked') return 'Saving memory is off, so nothing was imported.'
      return `Imported: ${done.facts} saved, ${done.pending} waiting for you, ${done.reminders} reminders. What Aielia already had was left as it was.`
    })
  }

  /** A saved conversation brought back as a chat of its own, and opened. */
  async function handleImportConversation(file: File): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant || busy) return
    const read = parseConversationImport(await file.text())
    if (!read.ok) { await dialogs.confirm(read.reason, { yes: 'OK', title: 'Not imported' }); return }
    const id = newId()
    try {
      // Files too long to send whole are kept beside the chat again.
      const store = documentStore
      const messages = store ? await Promise.all(read.messages.map(async (m) => (m.role === 'user' ? { ...m, content: await keepLongFiles(m.content, id, store) } : m))) : read.messages
      await assistant.importConversation(id, messages)
    } catch (error) {
      await documentStore?.removeSession(id).catch(() => undefined)
      await dialogs.confirm(`The conversation could not be imported: ${error instanceof Error ? error.message : String(error)}`, { yes: 'OK', title: 'Not imported' })
      return
    }
    if (shownProject) await keepProjects(fileChat(projects, id, shownProject))
    await refreshSidebar()
    await handleOpenConversation(id)
  }

  const memoryPanelHandlers = {
    onImport: (file: File) => void handleImportMemory(file),
    onConfirm: (selector: string) => void runMemoryAction((a) => memoryActions(a).confirm(selector)),
    onReject: (selector: string) => void runMemoryAction((a) => memoryActions(a).reject(selector)),
    onForget: (selector: string, erase?: boolean) => void askThen(
      erase
        ? `Erase “${factText(memoryPanelData?.summary.facts, selector)}” for good? It is also removed from the history, so it cannot be undone.`
        : `Forget “${factText(memoryPanelData?.summary.facts, selector)}”? Aielia stops using it.`,
      erase ? 'Erase' : 'Forget', Boolean(erase), (a) => memoryActions(a).forget(selector, erase)),
    onUndo: (seq: number) => void runMemoryAction((a) => memoryActions(a).undo(seq)),
    onForgetArchived: (selector: string) => void askThen(`Erase “${factText(memoryPanelData?.archive, selector)}” for good? This cannot be undone.`, 'Erase', true, (a) => memoryActions(a).forgetArchived(selector)),
    onAcceptProposal: (selector: string) => void runMemoryAction((a) => memoryActions(a).acceptProposal(selector)),
    onDismissProposal: (selector: string) => void runMemoryAction((a) => memoryActions(a).dismissProposal(selector)),
    onRestoreArchived: (selector: string) => void runMemoryAction((a) => memoryActions(a).restoreArchived(selector)),
    onForgetDigests: (id?: string) => void askThen(id === undefined ? 'Forget all session summaries? This cannot be undone.' : 'Forget this session summary? This cannot be undone.', 'Forget', true, (a) => memoryActions(a).forgetDigests(id)),
    // The Memory panel's counterpart of /memory export: the same JSON, as a download (D4).
    onExport: (format: 'json' | TextFormat) => void runMemoryAction((a) => memoryActions(a).exportMemory(saveMemoryExport(format))),
    onConsolidate: () => void runMemoryAction((a) => memoryActions(a).consolidate()),
    onSetEnabled: (enabled: boolean) => void runMemoryAction((a) => memoryActions(a).setEnabled(enabled)),
    // The command line names the mode by the word it is typed with; here it is named as the list names it.
    onSetMode: (mode: MemoryWriteMode) => void runMemoryAction(async (a) => { await memoryActions(a).setMode(mode, keepMemoryMode); return `What may be saved: ${MEMORY_MODE_OPTIONS.find((o) => o.value === mode)?.label.split(': ')[0] ?? mode}.` }),
  }

  /** What a failed piece of the screen's own work (reading or writing what it keeps) says in the chat: nothing fails silently. */
  const couldNot = (what: string) => (error: unknown): void => {
    console.error(`[could not ${what}]`, error)
    showErrorLine(`Could not ${what}. ${classifyError(error, config.llmBackend).message}`)
  }
  const showPanel = (tab: string): void => setGoTo({ tab })
  /** A removed attachment takes its button with it: the keyboard goes to the next one, else the one before, else the message box. */
  const keepAtChips = (at: number): void => {
    const chips = (): Element[] => Array.from(document.querySelectorAll('.app__files button'))
    keepFocus(() => chips()[at], () => chips()[at - 1], () => composerRef.current)
  }
  const showMain = (): void => setGoTo({ tab: 'main' })
  /** Cancel or Back inside a panel: the keyboard goes to the rail button that opened it. */
  const closePanel = (): void => setGoTo({ tab: 'main', back: true })

  async function handleOpenSettings(focus?: string): Promise<void> {
    setGoTo({ tab: 'settings', focus })
    void loadDiagnostics().catch(couldNot('read the diagnostics'))
  }

  // Offered where Routines can be reached: inside the desktop app, or on hosted pages that have one.
  const openRoutines = appSwitchHandler('chat', { desktop: (target) => setView(target) })
  const routinesReachable = isTauri() || webSwitchUrl('routines') !== undefined
  const makeRoutine: MakeRoutine = async (reminder, repeat) => ({ ...(await makeReminderRoutine(config, reminder, repeat)), open: () => openRoutines?.('routines') })
  const reminderBar = useReminders(() => reminders, routinesReachable ? makeRoutine : undefined, hasReminderRoutine)

  /** The list of chats and the running total, read again. Neither is worth failing a turn or a screen over. */
  async function refreshSidebar(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    try {
      setConversations(await assistant.listConversations())
      if (projectStore) setProjects(await projectStore.load())
      const state = await assistant.getSpendState(sessionIdRef.current)
      setSpend({ usd: state.cumulativeCostUsd, tokens: state.cumulativeInputTokens + state.cumulativeOutputTokens, calls: state.cumulativeCalls })
    } catch (error) {
      console.error('[could not read the list of chats]', error)
    }
  }

  async function keepProjects(next: Projects): Promise<void> {
    setProjects(next)
    try {
      await projectStore?.save(next)
    } catch (error) {
      couldNot('save the project')(error)
    }
  }

  async function handleDeleteProject(project: Project): Promise<void> {
    if (!(await dialogs.confirm(`Delete the project “${project.name}”? Its instructions and files are removed. Its chats are kept.`, { yes: 'Delete' }))) return
    setEditedProject(undefined)
    setShownProject('')
    await keepProjects(removeProject(projects, project.id))
  }

  async function noteConversation(id: string, unansweredMessage?: string): Promise<void> {
    try {
      await assistantRef.current?.noteConversation(id, unansweredMessage)
    } catch (error) {
      console.error('[could not list the chat]', error)
    }
    await refreshSidebar()
  }

  /** Cross-session transcript search (GUI equivalent of the CLI's /search) — see SearchPanel.tsx's doc comment. Returns no results rather than throwing while the assistant is still starting up, same "still starting up" grace every other assistant-backed handler here gives. */
  async function handleSearchTranscript(query: string): Promise<TranscriptSearchHit[]> {
    const assistant = assistantRef.current
    if (!assistant) return []
    return assistant.searchTranscript(query)
  }

  /** GUI equivalent of the CLI's /goals (R5, "Visibility") — see GoalsPanel.tsx's doc comment. Resets to the loading state on every open rather than showing stale data from a prior open, then populates from the same getGoalGraphState() query layer the CLI reads through. */
  const handleOpenGoals = (): Promise<void> =>
    openPanelFlow({ ...session, show: () => showPanel('goals'), loading: () => setGoalGraphState(null), set: setGoalGraphState, load: (assistant, id) => assistant.getGoalGraphState(id) }).catch((error) => { closePanel(); couldNot('read the goals')(error) })

  async function refreshPlanGraph(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    setPlanGraphSource(await assistant.getPlanGraph(sessionIdRef.current))
  }

  // Only a graph opened on this visit is closed by Back: one remembered as open is how the screen starts.
  const [vizAsked, setVizAsked] = useState(false)
  const [vizWide, setVizWide] = useState(false)
  useBackCloses(planGraphModeEnabled && planVizOpen && vizAsked, () => setPlanVizOpenPersisted(false))
  useBackCloses(planGraphModeEnabled && planVizOpen && planVizFullscreen && vizWide, () => setPlanVizFullscreenPersisted(false), BACK_VIEW)

  function setPlanVizOpenPersisted(open: boolean): void {
    setPlanVizOpen(open)
    setVizAsked(open)
    writePlanVizPref(PLAN_VIZ_OPEN_KEY, open)
    if (open) void refreshPlanGraph()
  }

  function setPlanVizFullscreenPersisted(fullscreen: boolean): void {
    setPlanVizFullscreen(fullscreen)
    setVizWide(fullscreen)
    writePlanVizPref(PLAN_VIZ_FULLSCREEN_KEY, fullscreen)
  }

  /** Browser only: wipes everything the chat keeps in this browser, then reloads into a fresh start. */
  const handleDeleteAllData = async (): Promise<void> => {
    await deleteAllDataFlow({
      ...session,
      confirm: () => true,
      // Every chat's waiting requests are ended first: a card still open in another tab must find nothing to approve.
      deleteData: async () => {
        const assistant = assistantRef.current
        for (const id of new Set([...((await assistant?.listConversations?.()) ?? []).map((c) => c.id), sessionIdRef.current])) await assistant?.endWaitingRequests?.(id).catch(() => undefined)
        forgetScreen('chat')
        await deleteChatData({ localKeys: [SESSION_ID_KEY, SPEND_SCOPE_KEY, PLAN_VIZ_OPEN_KEY, PLAN_VIZ_FULLSCREEN_KEY, CHAT_MODE_KEY, PENDING_DELETE_KEY] })
        // Every saved key and token, the other screens' copies too.
        deleteStoredKeys()
      },
      reload: () => window.location.reload(),
    })
  }

  /** A conversation that is left gets its handoff digest, as the terminal app's does at its end; it is not waited for. */
  const leaveConversation = (id: string): void => {
    void assistantRef.current?.endSession?.(id)?.catch((error: unknown) => console.error('[could not summarise the chat left behind]', error))
  }

  /** New chat: the one on screen stays in the list. An empty one is already new. */
  const handleNewChat = (): void => {
    showMain()
    setShowDemo(false)
    // Files waiting to be sent belong to the chat being left, also when that one is still empty.
    takeFiles()
    const id = entries.length === 0 ? sessionIdRef.current : newId()
    // A chat started while a project is shown belongs to it.
    if (shownProject) void keepProjects(fileChat(projects, id, shownProject))
    if (entries.length === 0) return
    leaveConversation(sessionIdRef.current)
    startSession(id)
    composerRef.current?.focus()
  }

  async function handleOpenConversation(id: string): Promise<void> {
    await openConversation(id).catch(couldNot('open that chat'))
  }

  async function openConversation(id: string): Promise<void> {
    const assistant = assistantRef.current
    showMain()
    if (!assistant || busy || id === sessionIdRef.current) return
    leaveConversation(sessionIdRef.current)
    startSession(id)
    const transcript = await assistant.getTranscript(id)
    // The person may have moved on while it was read.
    if (sessionIdRef.current !== id) return
    const stored = restoredEntries(transcript as Parameters<typeof restoredEntries>[0], storedEntry)
    setEntries((prev) => (prev.length > 0 ? prev : stored))
    await showPendingApproval(assistant, id)
    await showUnanswered(assistant, id)
    if (sessionIdRef.current !== id) return
    setPlanState(await assistant.getPlanState(id))
    if (planGraphModeEnabled) void refreshPlanGraph()
  }

  /** A request still waiting for a yes when this conversation was left comes back as its card; one that cannot be offered again is said so. Call after the stored messages are shown. */
  async function showPendingApproval(assistant: PersonalAssistant, id: string): Promise<void> {
    const question = await assistant.getPendingQuestion?.(id).catch((error: unknown) => { console.warn('Could not restore the waiting question:', error); return undefined })
    if (question && sessionIdRef.current === id) {
      const card: ChatEntry = { id: `question-${question.pendingClarificationId}`, kind: 'clarification', pendingMessage: question.userMessage, pendingClarificationId: question.pendingClarificationId, questions: question.questions }
      setShowDemo(false)
      setEntries((prev) => (prev.some((e) => e.kind === 'clarification' && e.pendingClarificationId === question.pendingClarificationId) ? prev : [...prev, card]))
    }
    const plan = await assistant.getPendingPlanApproval?.(id).catch((error: unknown) => { console.warn('Could not restore the waiting plan:', error); return undefined })
    if (plan && sessionIdRef.current === id) {
      const card: ChatEntry = { id: `plan-${plan.planApprovalId}`, kind: 'plan_approval', pendingMessage: plan.userMessage, planApprovalId: plan.planApprovalId, planApproval: plan.planApproval }
      setShowDemo(false)
      setEntries((prev) => (prev.some((e) => e.kind === 'plan_approval' && e.planApprovalId === plan.planApprovalId) ? prev : [...prev, card]))
    }
    const pending = await assistant.getPendingApproval?.(id).catch((error: unknown) => { console.warn('Could not restore the waiting request:', error); return undefined })
    if (!pending || sessionIdRef.current !== id) return
    setShowDemo(false)
    // A dropped request that had nothing staged is now part of the conversation: its message, then what became of it.
    if (pending.status === 'dropped' && pending.userMessage !== undefined) {
      const kept: ChatEntry[] = [{ ...storedEntry('user', pending.userMessage), id: `dropped-message-${id}` }, { ...storedEntry('assistant', pending.note), id: `dropped-note-${id}` }]
      setEntries((prev) => (prev.some((e) => e.id === kept[1]!.id) ? prev : [...prev, ...kept]))
      return
    }
    const entry: ChatEntry = pending.status === 'pending'
      ? { id: `pending-${pending.pendingActionId}`, kind: 'approval', pendingMessage: pending.userMessage, reason: pending.reason, riskLevel: 'HIGH', pendingActionId: pending.pendingActionId, pendingActionKind: pending.pendingActionKind }
      : { id: `pending-note-${id}`, kind: 'explain', command: 'Approval', lines: [pending.note] }
    setEntries((prev) => (prev.some((e) => e.id === entry.id || (e.kind === 'approval' && entry.kind === 'approval' && e.pendingActionId === entry.pendingActionId)) ? prev : [...prev, entry]))
  }

  /** Messages that got no reply (cut off, failed, stopped or still queued) come back marked as unanswered. */
  async function showUnanswered(assistant: PersonalAssistant, id: string): Promise<void> {
    const lost = await unanswered(id, await assistant.getTranscript(id))
    if (lost === 'running' || sessionIdRef.current !== id) return
    if (lost.length === 0) return
    setShowDemo(false)
    setEntries((prev) => {
      if (prev.some((e) => e.kind === 'user' && e.unanswered)) return prev
      const next = [...prev]
      lost.forEach((content, i) => {
        const last = next.at(-1)
        if (i === 0 && last?.kind === 'user' && last.content === content) next[next.length - 1] = { ...last, unanswered: true }
        else next.push({ id: `unanswered-${id}-${i}`, kind: 'user', content, unanswered: true })
      })
      return next
    })
    // A chat whose first message was cut off is listed too, so it can be found again.
    await noteConversation(id, lost[0])
  }

  function sendAgain(entryId: string, message: string): void {
    if (busy) return
    if (keyMissing) return askSetup()
    setEntries((prev) => [...prev.filter((e) => e.id !== entryId), { id: newId(), kind: 'user', content: message }])
    void runTurn(message, false)
  }

  /** Takes a queued message back before the running reply has picked it up. */
  function removeQueued(id: string, content: string): void {
    if (!steeringChannelRef.current.remove(content)) {
      setUndoNotice('Aielia has already picked that message up, so it cannot be removed.')
      setTimeout(() => setUndoNotice(null), 10_000)
      return
    }
    queuedUserMessagesRef.current = queuedUserMessagesRef.current.filter((m) => m.id !== id)
    setQueuedUserMessages(queuedUserMessagesRef.current)
    unqueue(sessionIdRef.current, content)
  }

  async function handleDeleteConversation(conversation: Conversation): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant || busy) return
    if (!(await dialogs.confirm(`Delete “${conversation.title}”? Its messages are removed and cannot be reopened or searched. What Aielia remembers about you is kept.`, { yes: 'Delete' }))) return
    if (conversation.id === sessionIdRef.current) startSession(newId())
    setConversations((prev) => prev.filter((c) => c.id !== conversation.id))
    await finishDeletes(assistant, [conversation.id])
    await refreshSidebar()
  }

  /** Deletes chats, noting each one first: a reload before the store has finished leaves the note, and the next load finishes the job. */
  async function finishDeletes(assistant: PersonalAssistant, ids: string[]): Promise<void> {
    const noted = (): string[] => JSON.parse(safeStorage.getItem(PENDING_DELETE_KEY) ?? '[]') as string[]
    safeStorage.setItem(PENDING_DELETE_KEY, JSON.stringify([...new Set([...noted(), ...ids])]))
    for (const id of ids) {
      try {
        const deleted = await assistant.deleteConversation(id)
        if (deleted?.inProgress) {
          // Not deleted, and not noted for later either: the chat stays in the list and the person decides again.
          safeStorage.setItem(PENDING_DELETE_KEY, JSON.stringify(noted().filter((n) => n !== id)))
          setUndoNotice(RUNNING_NOTICE)
          setTimeout(() => setUndoNotice(null), 10_000)
          continue
        }
        await pictureStore?.removeSession(id)
        await documentStore?.removeSession(id)
        forgetUnanswered(id)
        const kept = await projectStore?.load()
        if (kept && id in kept.of) await projectStore?.save(fileChat(kept, id, undefined))
        safeStorage.setItem(PENDING_DELETE_KEY, JSON.stringify(noted().filter((n) => n !== id)))
      } catch (error) {
        couldNot('delete the chat')(error)
      }
    }
  }

  async function handleRename(title: string): Promise<void> {
    await assistantRef.current?.renameConversation(sessionIdRef.current, title).catch(couldNot('rename the chat'))
    await refreshSidebar()
  }

  /** Shows the conversation `id`: everything derived from the one on screen is reset. */
  function startSession(id: string): void {
    sessionIdRef.current = id
    setEditing(false)
    takeFiles()
    setCurrentId(id)
    rememberSession(id)
    setShowDemo(false)
    setEntries([])
    setLastTurnUsage(undefined)
    setSessionUsage(undefined)
    setMemorySummary(null)
    setHealthChecks(null)
    setTranscriptLength(0)
    setActivePlanStatus(undefined)
    setPlanState(null)
    setPlanGraphSource(null)
    setLivePlanTasks([])
  }

  /** GUI equivalent of /export — saves the transcript in the chosen format. The Markdown file is the same as the command's. */
  const handleExportTranscript = (format: TextFormat): Promise<void> =>
    exportTranscriptFlow({
      ...session,
      // A saved conversation holds a long file's whole text, as it does a short one's.
      assistant: () => {
        const assistant = session.assistant()
        return assistant && { getTranscript: async (id: string) => { const messages = await assistant.getTranscript(id); return documentStore ? inlineDocuments(messages, documentStore) : messages } }
      },
      save: (transcript) => {
        const saved = format === 'markdown'
          ? saveFile(defaultExportFilename(), formatTranscriptMarkdown(transcript), 'text/markdown')
          : exportText(format, conversationDocument(transcript), { title: conversations.find((c) => c.id === sessionIdRef.current)?.title || 'Conversation', generator: 'Aielia', aiGenerated: true })
        void saved.catch((error: unknown) => showErrorLine(`The conversation could not be saved: ${error instanceof Error ? error.message : String(error)}`))
      },
    }).catch(couldNot('read the conversation to save it'))

  /** GUI equivalent of /undo: the shared planUndo decides what is there to remove (an answered exchange, or only the request waiting for approval), and the matching entries leave the screen. */
  const handleUndoLastTurn = async (): Promise<void> => {
    // An unanswered message is only on the screen: taking it back drops it, never the exchange before it.
    const last = entries.at(-1)
    if (last?.kind === 'user' && last.unanswered) {
      setEntries((prev) => prev.filter((e) => e.id !== last.id))
      removeUnanswered(sessionIdRef.current, last.content)
      return
    }
    return undoLastTurnFlow({ ...session, plan: planUndo, notice: setUndoNotice, dropEntries: (wasPendingApproval) => setEntries((prev) => {
      const left = removeUndoneEntries(prev, wasPendingApproval)
      // A failed message that leaves the screen with what was undone is taken back too.
      for (const e of prev) if (e.kind === 'user' && !left.includes(e)) removeUnanswered(sessionIdRef.current, e.content)
      return left
    }) }).catch(couldNot('undo that'))
  }

  // True once the assistant has been built (or could not be): what was sent on the loading screen can go then.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    let cancelled = false
    void mountChatApp({
      createConfigStore, hasHost: isTauri,
      readHostEnv: async () => {
        const envBackend = await invoke<string | null>('get_env_llm_backend')
        envOverridesRef.current = { ...envOverrides, ...llmBackendFromEnvValue(envBackend) }
      },
      resolve: (persisted) => resolveConfig({ ...envDefaults, ...persisted }, envOverridesRef.current),
      cancelled: () => cancelled,
      applyConfig: (store, persisted, resolved) => {
        configStoreRef.current = store
        setConfig(resolved.config)
        setOverriddenKeys(resolved.overriddenKeys)
        setLayerPins(applyBrowserLayerSettings(resolved.config.layers))
        if (store instanceof TauriConfigStore) setApiKeyMigrationNotice(store.consumeMigrationNotice())
        setNeedsSetup(isFirstRun(persisted, new Set([...resolved.overriddenKeys, ...envDefaultKeys])) && !setupPutOff())
      },
      configProblem: (config) => { configProblemRef.current = spendLimitProblem(config); return configProblemRef.current },
      showProblem: showErrorLine,
      buildAssistant: (config) => buildAssistant(config, applyDesktopHost),
      setAssistant: keepAssistant,
      getTranscript: (assistant) => {
        // A conversation kept by an earlier version is not on the list yet.
        void (async () => { await finishDeletes(assistant, JSON.parse(safeStorage.getItem(PENDING_DELETE_KEY) ?? '[]') as string[]); await assistant.adoptConversation?.(sessionIdRef.current); await refreshSidebar() })().catch((error) => console.error('[could not list the chat]', error))
        return assistant.getTranscript(sessionIdRef.current)
      },
      restoreEntries: (transcript) => restoredEntries(transcript as Parameters<typeof restoredEntries>[0], storedEntry),
      showStored: (stored) => {
        setShowDemo(false)
        setEntries((prev) => (prev.length > 0 ? prev : stored))
      },
      shownStored: async (assistant) => {
        await showPendingApproval(assistant, sessionIdRef.current)
        await showUnanswered(assistant, sessionIdRef.current)
      },
      planGraphEnabled: (config) => isPlanGraphEnabled(config.planGraphMode),
      loadPlanGraph: async (assistant) => setPlanGraphSource(await assistant.getPlanGraph(sessionIdRef.current)),
    }).catch((error: unknown) => {
      // Kept as the config problem, so a message sent afterwards says why rather than "still starting up".
      configProblemRef.current = `Could not start: ${startFailure(error)}`
      showErrorLine(configProblemRef.current)
    }).then(() => { if (!cancelled) setStarted(true) })
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- runs once, when the page opens

  useEffect(() => { if (takeComposerFocus()) composerRef.current?.focus() }, [])

  const handleSaveSettings = async (patch: Partial<AssistantConfig>): Promise<void> => {
    await saveChatSettings(
      {
        store: () => configStoreRef.current,
        turnRunning: () => turnAbortRef.current !== null,
        busy: () => busy,
        queued: () => queuedSettingsRef.current,
        setQueued: (queued) => { queuedSettingsRef.current = queued },
        resolve: (persisted) => resolveConfig({ ...envDefaults, ...persisted }, envOverridesRef.current),
        apply: (resolved) => {
          setConfig(resolved.config)
          setOverriddenKeys(resolved.overriddenKeys)
          // Before the rebuild: layers read their flags per turn, but a hook wired at build time must see the new choice too.
          setLayerPins(applyBrowserLayerSettings(resolved.config.layers))
        },
        configProblem: (config) => { configProblemRef.current = spendLimitProblem(config); return configProblemRef.current },
        showProblem: showErrorLine,
        buildAssistant: (config) => buildAssistant(config, applyDesktopHost),
        setAssistant: keepAssistant,
        setNeedsSetup,
        showChat: () => { setView('chat'); showMain() },
      },
      patch,
    )
    const store = configStoreRef.current
    if (store instanceof BrowserConfigStore && store.consumeSaveProblem()) showErrorLine('This browser did not keep your settings (its storage is full or blocked). They apply until you close or reload the page.')
  }

  /** For a change made outside the Settings screen (the model picker, a command): nobody is waiting for the answer, so a failure is said in the chat. */
  const saveSettingsOrSay = (patch: Partial<AssistantConfig>): void => {
    void handleSaveSettings(patch).catch((error: unknown) => {
      console.error('[could not apply the settings]', error)
      showErrorLine(`Your settings could not be applied: ${startFailure(error)}`)
    })
  }

  const toolBuild = useRef(0)

  /** Keeps the tool servers and builds the assistant again with them. Settings stays open; the section is off while a turn runs. */
  const handleToolServers = (next: ExternalServer[]): void => {
    saveToolServers(next)
    setToolServers(next)
    if (configProblemRef.current) return
    // Two changes in a row build twice: only the build of the newest list is kept, whichever finishes last.
    const build = ++toolBuild.current
    void buildAssistant(config, applyDesktopHost).then((assistant) => { if (build === toolBuild.current) keepAssistant(assistant) }, (error) => {
      console.error('[could not apply the tool servers]', error)
      showErrorLine(`The tool servers could not be applied: ${startFailure(error)}`)
    })
  }

  /** Shows what the host allows; a declined shell request also turns the setting off, so it is not asked again at every start. */
  const applyDesktopHost = (host: DesktopHost): void => {
    setShellNotice(host.shellDeclined ? SHELL_DECLINED : null)
    applyHostAnswer<WorkspaceInfo>(
      { setWorkspace: setActiveWorkspace, switchShellOff: () => { setConfig((prev) => ({ ...prev, enableShell: false })); void configStoreRef.current?.save({ enableShell: false }) } },
      host,
    )
  }

  useEffect(() => {
    if (!isTauri()) return
    void import('@tauri-apps/api/app').then((m) => m.getVersion()).then(setAppVersion, () => undefined)
  }, [])

  /** A line in the chat that says what is wrong and offers no Retry. */
  function showErrorLine(content: string): void {
    setEntries((prev) => [...prev, { id: newId(), kind: 'error', content, retryable: false, retryMessage: '', retryApproved: false }])
  }

  /** One model turn: the order of the calls is the runtime part's; this passes the screen's state, the shared presentation and the assistant. */
  function runTurn(
    message: string,
    approved: boolean,
    pendingActionId?: string,
    pendingClarificationId?: string,
    clarificationAnswer?: AskResponse,
    planApprovalId?: string,
    planDecision?: PlanDecision,
    planEdits?: PlanApprovalEdits,
  ): Promise<void> {
    let connectFailure = false
    const turnSession = sessionIdRef.current
    let answered = false
    setShellNotice(null)
    // A message is noted until it is answered; an answer to a card has its own record.
    const ended = pendingActionId || pendingClarificationId || planApprovalId
      ? undefined
      : noteRunning(turnSession, message, () => assistantRef.current?.getTranscript(turnSession))
    // What the chat's project adds to this turn, and the name its memory is filed under.
    openProject = projectOf(projects, turnSession)
    assistantRef.current?.setActiveProject?.(openProject?.name ?? (config.activeProject || defaultProjectRef.current || ''))
    return runChatTurn<PersonalAssistant, AssistantTurnResult, AssistantToolStep, AssistantProgress, { id: string; content: string }, { message: string; reason: string }, AssistantConfig>(
      {
        assistant: () => assistantRef.current,
        startupProblem: () => configProblemRef.current,
        sending: rememberUserUrls,
        setAbort: (abort) => { turnAbortRef.current = abort },
        sessionId: () => sessionIdRef.current,
        // Passed unconditionally, as the CLI does (platform plumbing: the channel is this surface's own, the absorption logic is in assistant.turn()); with goalGraphModeEnabled false the composer stays disabled while busy, so nothing ever reaches it (INV-43).
        steeringChannel: () => steeringChannelRef.current,
        live: dispatchLive,
        livePlanTasks: (p) => { if (p.planTasks) setLivePlanTasks(p.planTasks) },
        afterTurn: (assistant) => {
          // The persistent plan-mode banner state (drafting/awaiting_approval/active/none), whichever status branch fires.
          void assistant.getPlanState(sessionIdRef.current).then(setPlanState)
          // Plan graph: the persisted record is now authoritative, so the live overlay goes and it is queried again.
          if (planGraphModeEnabled) {
            setLivePlanTasks([])
            void refreshPlanGraph()
          }
        },
        present: (result, text, toolSteps, assistant) => {
          // What to show is decided once, in turn-presentation.ts (the CLI prints the same decision); this only renders it.
          const shown = presentTurnResult(result)
          // A card waiting for a yes or for details is kept by the assistant; a stop or a failure leaves the message unanswered.
          answered = result.status !== 'cancelled' && result.status !== 'escalated'
          // The card must not go on saying "Approved" for an answer that was not carried out here.
          if (result.approvalRefused) setEntries((prev) => prev.map((e) => (e.kind === 'approval' && e.pendingActionId === pendingActionId ? { ...e, resolution: 'closed' as const } : e)))
          const draft = turnEntryFor(shown, text, { result, toolSteps, memoryInjection: assistant.getLastMemoryInjection(), defaultEscalationReason: DEFAULT_ESCALATION_REASON }) as ChatEntryDraft
          return { draft: draft.kind === 'approval' && result.plannedActions ? { ...draft, plannedActions: result.plannedActions } : draft, isReply: isReplyEntry(shown) }
        },
        onReply: (result) => {
          setActivePlanStatus(result.planStatus)
          if (result.usage) {
            const withCost = priceUsage(result.usage)
            setLastTurnUsage(withCost)
            setSessionUsage((prev) => accumulateUsage(prev, withCost))
          } else {
            setLastTurnUsage(undefined)
          }
        },
        classify: (err) => {
          // Refused or unreachable or busy: the model was never asked, so the message goes back in the box (when it is empty) to send again.
          connectFailure = needsConnection(err)
          // A full store may not have kept the message either, so it goes back in the box too.
        const full = /quotaexceeded/i.test(`${(err as Error | null)?.name ?? ''} ${(err as Error | null)?.message ?? ''}`)
        if (!approved && !pendingActionId && (connectFailure || full || (err as { cause?: { status?: number } } | null)?.cause?.status === 429)) putBack(message)
          return classifyError(err, config.llmBackend)
        },
        addEntry: (draft) => setEntries((prev) => [...prev, { id: newId(), ...draft, ...(draft.kind === 'error' && connectFailure ? { connect: true } : {}) } as ChatEntry]),
        // What was held back while the turn ran is released after the reply entry, which is already queued.
        heldBack: () => {
          // Messages queued into a turn that gave no reply were not answered by it either.
          if (!answered) for (const m of queuedUserMessagesRef.current) keepUnanswered(turnSession, m.content)
          return { queuedMessages: queuedUserMessagesRef.current, declines: pendingDeclinesRef.current.splice(0), settings: queuedSettingsRef.current, steeringEnabled: goalGraphModeEnabled }
        },
        clearQueuedMessages: () => { queuedUserMessagesRef.current = []; setQueuedUserMessages([]); keepQueued(sessionIdRef.current, []) },
        clearQueuedSettings: () => { queuedSettingsRef.current = null },
        recordDecline: (m, r) => void recordDecline(m, r),
        saveSettings: saveSettingsOrSay,
        // assistant.turn() absorbs queued steering messages as they arrive; this drain is the backstop for what it left, dispatched as ordinary follow-up turns in arrival order.
        drainSteering: () => void drainSteeringChannel(),
      },
      message,
      { approved, pendingActionId, pendingClarificationId, clarificationAnswer, planApprovalId, planDecision, planEdits, answerOnly: chatMode === 'answer' },
    ).finally(() => {
      ended?.(answered)
      // A chat whose only message got no reply is listed too, so it can be found again.
      void noteConversation(turnSession, ended && !answered ? message : undefined)
      void reminderBar.refresh()
    })
  }

  /** Set while the drain runs: each turn it starts ends by asking for a drain again, and that must not start a second one beside it. */
  const draining = useRef(false)

  async function drainSteeringChannel(): Promise<void> {
    if (draining.current) return
    draining.current = true
    try {
      // Read again after each batch: what was sent during these turns follows them, in order.
      for (;;) {
        const waiting = steeringChannelRef.current.poll().map((event) => event.message)
        if (waiting.length === 0) return
        for (const [i, message] of waiting.entries()) {
          // Those not yet started stay kept: a reload now would lose them.
          keepQueued(sessionIdRef.current, waiting.slice(i + 1))
          await runTurn(message, false)
        }
      }
    } finally {
      draining.current = false
    }
  }

  // The box grows with its text however the text got there (typing, "Edit and send again", a next-step chip, dictation); CSS caps it.
  useLayoutEffect(() => {
    const box = composerRef.current
    if (!box) return
    box.style.height = 'auto'
    if (input && box.scrollHeight > 0) box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`
  }, [input, view, needsSetup])

  /** The composer is emptied once its text has been taken as a command or a message; the first-load illustration is done with. */
  function clearComposer(): void {
    setShowDemo(false)
    setInput('')
  }

  /** The commands the screen answers itself (/why and its siblings, /project, /email, /undo-action): shared parsing and wording (run-explain.ts, project-command.ts, email-command.ts, undo-action-command.ts), sequenced by the runtime part. Returns whether `message` was one. */
  function answerCommand(message: string): boolean {
    const show: CommandAnswer = (command, lines) => setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command, lines }])
    return answerChatCommand(message, {
      clearComposer, answer: show,
      isExplainCommand: (m) => (EXPLAIN_COMMANDS as readonly string[]).includes(m),
      hasPlanStatus: () => Boolean(activePlanStatus),
      getGoalGraph: async () => assistantRef.current?.getGoalGraphState(sessionIdRef.current),
      explain: (m, goalGraph) => explainCommand(m, explainInputFromEntries(entries, { memoryInjection: assistantRef.current?.getLastMemoryInjection(), planStatus: activePlanStatus, goalGraph })),
      activeProject: () => assistantRef.current?.getActiveProject(),
      parseProject: parseProjectCommand,
      saveActiveProject: (project) => { saveSettingsOrSay({ activeProject: project }) },
      parseEmail: parseEmailCommand, formatEmail: (parsed) => {
        const desktop = isTauri()
        if (parsed.kind === 'run' && desktop) setView('email')
        return appEmailLines(parsed, desktop)
      },
      assistantReady: () => assistantRef.current !== null,
      parseUndo: parseUndoActionCommand,
      listUndoLog: async () => formatUndoLogListing(await assistantRef.current!.listUndoLogEntries()),
      stageUndo: (id) => assistantRef.current!.stageUndoAction(id, sessionIdRef.current),
      showApproval: (staged) => setEntries((prev) => [...prev, { id: newId(), kind: 'approval', pendingMessage: '', reason: staged.reason, pendingActionId: staged.pendingActionId, pendingActionKind: 'revert' }]),
    })
  }

  /** The latest exchange, when it can be replaced: your message followed by nothing but the replies to it. */
  function latestExchange(): { at: number; message: string } | undefined {
    let at = entries.length - 1
    while (at >= 0 && (entries[at]!.kind === 'assistant' || entries[at]!.kind === 'explain')) at -= 1
    const user = entries[at]
    return user?.kind === 'user' && at < entries.length - 1 ? { at, message: user.content } : undefined
  }

  const seenReplies = useRef(new Map<string, ChatEntry>())

  /** Set while the latest exchange is being taken back or swapped: a second press meanwhile would take the one before it too. */
  const changingExchange = useRef(false)

  /** Takes the latest exchange back (the conversation only, never a file or command already carried out) and sends `message` in its place. */
  async function replaceLatestExchange(message: string): Promise<void> {
    if (changingExchange.current) return
    changingExchange.current = true
    await replaceExchange(message).catch((error: unknown) => {
      // The message being sent in its place is not lost.
      putBack(message)
      couldNot('replace your last message')(error)
    }).finally(() => { changingExchange.current = false })
  }

  async function replaceExchange(message: string): Promise<void> {
    const assistant = assistantRef.current
    const latest = latestExchange()
    if (!assistant || !latest || busy) return
    // The replaced exchange's reminders go with it: the new message or reply sets its own.
    // The reply that goes keeps its record of the run, for when its version is shown again.
    for (const e of entries.slice(latest.at)) if (e.kind === 'assistant') seenReplies.current.set(e.content, e)
    const session = sessionIdRef.current
    const replaced = await assistant.replaceLatestExchange(session, { removeReminders: true })
    // Another chat was opened meanwhile: the one asked for is changed in the store, and nothing of it belongs on this screen.
    if (sessionIdRef.current !== session) return
    if (replaced.inProgress) {
      setUndoNotice(RUNNING_NOTICE)
      setTimeout(() => setUndoNotice(null), 10_000)
    }
    if (!replaced.undone) return
    // Asking again for the same message sets the same reminder again, so only a changed message is worth a word.
    if (message !== latest.message && replaced.removedReminders?.length) {
      const names = replaced.removedReminders.map((t) => `“${t}”`).join(', ')
      setUndoNotice(`Removed the reminder your earlier message set: ${names}.`)
      setTimeout(() => setUndoNotice(null), 10_000)
    }
    void reminderBar.refresh()
    // What leaves the screen with the replaced exchange is not waiting for a reply any more.
    for (const e of entries.slice(latest.at)) if (e.kind === 'user') removeUnanswered(sessionIdRef.current, e.content)
    setEntries((prev) => [...prev.slice(0, latest.at), { id: newId(), kind: 'user', content: message }])
    void runTurn(message, false)
  }

  /** Shows another version of the latest exchange and goes on from it. */
  async function showVersion(index: number): Promise<void> {
    if (changingExchange.current) return
    changingExchange.current = true
    await switchVersion(index).catch(couldNot('show that version')).finally(() => { changingExchange.current = false })
  }

  async function switchVersion(index: number): Promise<void> {
    const assistant = assistantRef.current
    const latest = latestExchange()
    if (!assistant || !latest || busy) return
    const session = sessionIdRef.current
    const messages = await assistant.showExchangeVersion(session, index)
    if (!messages || sessionIdRef.current !== session) return
    for (const e of entries.slice(latest.at)) if (e.kind === 'assistant') seenReplies.current.set(e.content, e)
    // A version seen in this visit comes back as it was, with its record of the run.
    const shown = restoredEntries(messages as Parameters<typeof restoredEntries>[0], storedEntry).map((e) => (e.kind === 'assistant' ? (seenReplies.current.get(e.content) ?? e) : e))
    setEntries((prev) => [...prev.slice(0, latest.at), ...shown])
  }

  /** The "Why?" and "Sources" icons of a reply: the same lines as /why and /sources, about that reply. */
  function explainReply(command: '/why' | '/sources', entryIndex: number): void {
    const input = explainInputFromEntries(entries.slice(0, entryIndex + 1), { planStatus: activePlanStatus })
    setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command, lines: explainCommand(command, input) ?? [] }])
  }

  // Read again whenever the messages change; a screen with no assistant yet has none.
  const [version, setVersion] = useState<{ index: number; count: number } | undefined>(undefined)
  useEffect(() => {
    let gone = false
    setVersion(undefined)
    if (busy) return
    void assistantRef.current?.getExchangeVersion?.(sessionIdRef.current)?.then((v) => { if (!gone) setVersion(v) }, () => undefined)
    return () => { gone = true }
  }, [entries, busy])

  async function addFiles(picked: readonly File[]): Promise<void> {
    if (picked.length === 0) return
    setReading(true)
    try {
      const session = sessionIdRef.current
      const intake = {
        accepted: modelAcceptsImages(config.llmBackend, config.model),
        already: pictures.length,
        keep: async (file: File): Promise<string> => {
          if (!pictureStore) throw new Error('Aielia is still starting')
          return pictureStore.add(session, await readPicture(file))
        },
      }
      const keepLong = async (text: string): Promise<string> => {
        if (!documentStore) throw new Error('Aielia is still starting')
        return documentStore.add(session, text)
      }
      const { added, pictures: taken, problems } = await attachFiles(picked, files, intake, undefined, keepLong)
      setFiles((prev) => [...prev, ...added])
      setPictures((prev) => [...prev, ...taken])
      setFileNotes(problems)
    } finally {
      setReading(false)
    }
  }

  function takeFiles(): void {
    setFiles([])
    setPictures([])
    setFileNotes([])
  }

  /** Puts a message that was not sent back in the composer, files and all, unless something else is already there. */
  function putBack(message: string): void {
    const parsed = parseAttachedMessage(message)
    setInput((current) => current || parsed.text)
    setFiles((current) => (current.length > 0 ? current : parsed.files))
    setPictures((current) => (current.length > 0 ? current : parsed.pictures ?? []))
  }

  function cancelEdit(): void {
    setEditing(false)
    takeFiles()
    setInput('')
  }

  function submitMessage(): void {
    if (editing) {
      const message = composeAttachedMessage(input, files, pictures)
      if (!message || busy) return
      cancelEdit()
      void replaceLatestExchange(message)
      return
    }
    const resetComposer = (): void => setInput('')
    submitChatMessage(
      {
        // A slash line the screen does not run is answered with a note, never sent to the model.
        answerCommand: (message) => {
          if (answerCommand(message)) return true
          const note = unhandledCommandNote(message)
          if (note === undefined) return false
          clearComposer()
          setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command: message.split(/\s+/)[0]!, lines: [note] }])
          return true
        },
        keyMissing: () => keyMissing,
        // Asked of the turn itself, not of the last drawn screen: a press just as a reply ended was queued after the queue had been emptied, and never sent.
        busy: () => turnAbortRef.current !== null,
        steeringEnabled: () => goalGraphModeEnabled,
        needSetup: askSetup,
        queue: (message) => {
          takeFiles()
          // Composer/Send only stay enabled while busy when goalGraphModeEnabled (see the JSX below).
          steeringChannelRef.current.enqueue(message)
          resetComposer()
          queuedUserMessagesRef.current = enqueueMessage(queuedUserMessagesRef.current, { id: newId(), content: message })
          setQueuedUserMessages(queuedUserMessagesRef.current)
          keepQueued(sessionIdRef.current, [...queued(sessionIdRef.current), message])
        },
        send: (message) => {
          keepQueued(sessionIdRef.current, [])
          takeFiles()
          setShowDemo(false)
          resetComposer()
          setEntries((prev) => [...prev, { id: newId(), kind: 'user', content: message }])
          void runTurn(message, false)
        },
      },
      // A command is for the app itself, so it goes as typed and the files stay for the next message.
      input.trim().startsWith('/') ? input : composeAttachedMessage(input, files, pictures),
    )
  }

  // Send pressed on the loading screen, before this screen existed. With the setup on screen the text stays in the box instead.
  useEffect(() => {
    if (started && takePendingSend() && !needsSetup) submitMessage()
  }, [started]) // eslint-disable-line react-hooks/exhaustive-deps -- once, with what is on screen then

  /** The keys the chat takes before the pane's own: the command list's, and Escape out of an edit. */
  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (commands.onKeyDown(e)) return true
    if (e.key !== 'Escape' || !editing) return false
    e.preventDefault()
    cancelEdit()
    return true
  }

  /** A card or a retry left on screen from earlier starts a turn of its own: not while another one is running. Asked of the turn itself, not of the last drawn screen. */
  const turnRunning = (): boolean => turnAbortRef.current !== null

  function handleApprove(entryId: string, pendingMessage: string, pendingActionId?: string): void {
    if (turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'approval', { resolution: 'approved' }))
    void runTurn(pendingMessage, true, pendingActionId)
  }

  /** A declined message-level gate never re-enters turn(), so it is written to the transcript here, as the CLI does (assistant.recordDeclinedRequest). */
  async function recordDecline(message: string, reason: string): Promise<void> {
    try {
      await assistantRef.current?.recordDeclinedRequest(sessionIdRef.current, message, reason)
    } catch (err) {
      console.error('[could not record the declined request]', err)
    }
  }

  function handleDeny(entryId: string, pendingMessage: string, reason: string, pendingActionId?: string): void {
    // A staged action is discarded by a turn; a declined message-level request is only recorded, which can wait.
    if (pendingActionId && turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'approval', { resolution: 'denied' }))
    // The message-level risk gate (no pendingActionId) never re-enters turn() on decline; it is
    // only recorded. A staged write/shell/batch-research action is different: it must
    // resume via turn({approved: false, pendingActionId}) to actually discard it (batch also needs
    // this to get back the real "here's what I found before stopping" reply) — without this call,
    // Deny only changed local UI state and left the staged action to rot, never applied or
    // discarded (T8).
    declineApprovalFlow(
      { resume: () => void runTurn(pendingMessage, false, pendingActionId), deferRecord: () => pendingDeclinesRef.current.push({ message: pendingMessage, reason }), record: () => void recordDecline(pendingMessage, reason), turnRunning: () => turnAbortRef.current !== null },
      pendingActionId,
    )
  }

  /** Retries already pressed: a second click in the same instant must not send it twice. */
  const retried = useRef(new Set<string>())

  /** The Retry of a failed turn, once: it goes when pressed, and a new failure brings its own. */
  function handleRetryEntry(entry: Extract<ChatEntry, { kind: 'error' }>): void {
    if (turnRunning() || retried.current.has(entry.id)) return
    retried.current.add(entry.id)
    const same = (e: ChatEntry): boolean => e.id === entry.id || (e.kind === 'error' && entry.retryPendingActionId !== undefined && e.retryPendingActionId === entry.retryPendingActionId)
    setEntries((prev) => prev.map((e) => (e.kind === 'error' && same(e) ? { ...e, retryable: false } : e)))
    handleRetry(entry.retryMessage, entry.retryApproved, entry.retryPendingActionId)
  }

  function handleRetry(message: string, approved: boolean, pendingActionId?: string): void {
    const parsed = parseAttachedMessage(message)
    setInput((current) => (current === parsed.text ? '' : current))
    if (input === parsed.text) takeFiles()
    void runTurn(message, approved, pendingActionId)
  }

  /** AskQuestionCard's Submit — resumes via turn(pendingMessage, { pendingClarificationId, clarificationAnswer }), mirroring handleApprove's "resolved by ID" resume. */
  function handleAskSubmit(entryId: string, pendingMessage: string, pendingClarificationId: string, response: AskResponse): void {
    if (turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'clarification', { resolution: 'answered', answer: response }))
    void runTurn(pendingMessage, false, undefined, pendingClarificationId, response)
  }

  /** PlanApprovalCard's Approve — resumes via turn(pendingMessage, { planApprovalId, planDecision: 'approve' }), mirroring handleApprove's "resolved by ID" resume. */
  function handlePlanApprove(entryId: string, pendingMessage: string, planApprovalId: string): void {
    if (turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'approved' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'approve')
  }

  /** PlanApprovalCard's "Approve & don't re-prompt..." — P10's opt-in trust mode; same resume shape as handlePlanApprove, with 'approve_trusted' instead of 'approve'. */
  function handlePlanApproveTrusted(entryId: string, pendingMessage: string, planApprovalId: string): void {
    if (turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'approved_trusted' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'approve_trusted')
  }

  /** PlanApprovalCard's "Confirm edits & approve" — same resume shape as handlePlanApprove, plus the collected cancel/edit set. */
  function handlePlanApproveWithEdits(entryId: string, pendingMessage: string, planApprovalId: string, edits: PlanApprovalEdits): void {
    if (turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'approved_with_edits' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'approve_with_edits', edits)
  }

  /** PlanApprovalCard's Decline — discards the staged draft; see PlanApprovalService.resolvePendingPlanApproval's 'decline' branch. */
  function handlePlanDecline(entryId: string, pendingMessage: string, planApprovalId: string): void {
    if (turnRunning()) return
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'declined' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'decline')
  }

  // Settings changed while Write was out of sight: it is built again, with them, on the next visit.
  useEffect(() => { if (view !== 'write') setWriteKept(false) }, [config]) // eslint-disable-line react-hooks/exhaustive-deps

  // Before the screens below, which return early: a hook runs on every render.
  const commands = useCommandList(input, (name) => { setInput(`${name} `); composerRef.current?.focus() })

  const writeShown = view === 'write' && !sample && !needsSetup
  /** Every screen is returned through this, so that the kept Write stays where it is in the tree. After the screen, so it is not found first. */
  const withWrite = (screen: React.ReactNode): React.JSX.Element => (
    <>
      <Fragment key="screen">{screen}</Fragment>
      {(writeShown || writeKept) && (
        <div key="write" style={{ display: writeShown ? 'contents' : 'none' }}>
          <ScreenVisible.Provider value={writeShown}>
            <Suspense fallback={<AppOpening status="Opening Write…" />}><WriteHost config={config} onClose={() => setView('chat')} onSwitch={(t) => setView(t)} onOpened={() => setWriteKept(true)} /></Suspense>
          </ScreenVisible.Provider>
        </div>
      )}
    </>
  )

  if (sample) {
    // Closing it keeps it closed for as long as "Set up later" does: until the page is opened anew or reloaded.
    return withWrite(<ChatSample onAddKey={keyMissing || needsSetup ? askSetup : undefined} onClose={() => { putOffSetup(); setSample(false) }} />)
  }

  if (needsSetup) {
    return withWrite(
      <SetupWizard
        isDesktop={isTauri()}
        onComplete={(patch) => handleSaveSettings(config.llmBackend === 'local' && patch.llmBackend !== 'local' ? { model: undefined, ...patch } : patch)}
        onSkip={() => { putOffSetup(); setNeedsSetup(false) }}
      />
    )
  }

  if (view === 'write') return withWrite(null)

  if (view === 'email') {
    return withWrite(<Suspense fallback={<AppOpening status="Opening Email…" onBack={() => setView('chat')} />}><EmailHost config={config} onClose={() => setView('chat')} onSwitch={(t) => setView(t)} onModel={(m) => saveSettingsOrSay({ model: m })} /></Suspense>)
  }

  if (view === 'plan' || view === 'routines') {
    const Screen = NEW_APP_SCREENS[view]
    if (Screen) return withWrite(<Suspense fallback={<p>Opening…</p>}><Screen config={config} onClose={() => setView('chat')} onSwitch={(t) => setView(t)} /></Suspense>)
  }

  // The drop-down after "Aielia": on the desktop it opens the other screen inside the app, on the hosted pages it goes to that screen's page.
  const appSwitch = appSwitchHandler('chat', { desktop: (target) => setView(target) })

  const latest = busy ? undefined : latestExchange()
  const title = conversations.find((c) => c.id === currentId)?.title
  const model = config.model ?? defaultModelForBackend(config.llmBackend) ?? ''

  function panel(tab: string): React.ReactNode {
    if (tab === 'memory') return <MemoryPanel data={memoryPanelData} message={memoryPanelMessage} busy={memoryPanelBusy} onClose={closePanel} {...memoryPanelHandlers} />
    if (tab === 'goals') return <GoalsPanel state={goalGraphState} onCancel={closePanel} />
    if (tab === 'settings') {
      return (
        <SettingsScreen
          config={config}
          overriddenKeys={overriddenKeys}
          layerPins={layerPins}
          isDesktop={isTauri()}
          apiKeyMigrationNotice={apiKeyMigrationNotice}
          busy={busy}
          onSave={handleSaveSettings}
          onCancel={closePanel}
          onPickWorkspaceDirectory={isTauri() ? chooseWorkspaceDirectory : undefined}
          activeWorkspace={activeWorkspace}
          transcriptLength={transcriptLength}
          appVersion={appVersion}
          memorySummary={memorySummary}
          lastTurnUsage={lastTurnUsage}
          sessionUsage={sessionUsage}
          healthChecks={healthChecks}
          spendCapLine={spendCapLine}
          onDeleteAll={isTauri() ? undefined : () => void handleDeleteAllData()}
          onOpenMemory={() => void handleOpenMemory()}
          onOpenGoals={() => void handleOpenGoals()}
          onExport={(format) => void handleExportTranscript(format)}
          canExport={entries.length > 0}
        >
          <ToolServers servers={toolServers} available={config.llmBackend !== 'claude-cli'} busy={busy} fetchImpl={toolServerFetch} onChange={handleToolServers} />
        </SettingsScreen>
      )
    }
    if (searching) return <SearchPanel search={handleSearchTranscript} onCancel={() => setSearching(false)} onOpen={(id) => { setSearching(false); void handleOpenConversation(id) }} />
    if (editedProject) {
      const existing = projects.items.some((p) => p.id === editedProject.id)
      return (
        <ProjectEditor
          project={editedProject}
          onSave={(next) => { setEditedProject(undefined); setShownProject(next.id); void keepProjects(saveProject(projects, next)) }}
          onDelete={existing ? () => void handleDeleteProject(editedProject) : undefined}
          onCancel={() => setEditedProject(undefined)}
        />
      )
    }
    const listed = shownProject ? conversations.filter((c) => projects.of[c.id] === shownProject) : conversations
    const filter = (
      <ProjectPicker
        projects={projects.items}
        value={shownProject}
        onPick={setShownProject}
        onNew={() => setEditedProject({ id: newId(), name: '', instructions: '', files: [] })}
        onEdit={() => setEditedProject(projects.items.find((p) => p.id === shownProject))}
      />
    )
    return <ChatList filter={filter} filtered={Boolean(shownProject)} conversations={listed} currentId={currentId} busy={busy} onNew={handleNewChat} onOpen={(id) => void handleOpenConversation(id)} onDelete={(c) => void handleDeleteConversation(c)} onSearch={() => setSearching(true)} onImport={(file) => void handleImportConversation(file)} />
  }

  const lines: ChatLine[] = []
  const say = (key: string, from: 'you' | 'aielia', node: React.ReactNode, more?: Partial<ChatLine>): void => {
    lines.push({ id: lines.length, key, from, text: '', node, ...more })
  }
  const card = (key: string, node: React.ReactNode): void => say(key, 'aielia', node, { bare: true })
  entries.forEach((entry, entryIndex) => {
    switch (entry.kind) {
      case 'user':
        return say(entry.id, 'you', <ChatMessageBubble role="user" content={entry.content} onEdit={latest?.at === entryIndex ? () => { const sent = parseAttachedMessage(entry.content); setEditing(true); setInput(sent.text); setFiles(sent.files); setPictures(sent.pictures ?? []); composerRef.current?.focus() } : undefined} />, entry.unanswered ? { extra: (
          <div className="app__unsent" role="note">
            <span>Not answered: no reply was finished for this message.</span>
            <button type="button" className="write__link" disabled={busy} onClick={() => sendAgain(entry.id, entry.content)}>Send again</button>
          </div>
        ) } : undefined)
      case 'explain':
        return say(entry.id, 'aielia', <ExplainBubble command={entry.command} lines={entry.lines} />)
      case 'assistant':
        return say(entry.id, 'aielia', (
          <ChatMessageBubble
            role="assistant"
            content={entry.content}
            riskLevel={entry.riskLevel}
            proposerKind={entry.proposerKind}
            onRegenerate={latest && entryIndex > latest.at && entries.slice(entryIndex + 1).every((e) => e.kind === 'explain') ? () => void replaceLatestExchange(latest.message) : undefined}
            onWhy={() => explainReply('/why', entryIndex)}
            onSources={entry.sources?.length ? () => explainReply('/sources', entryIndex) : undefined}
            version={latest && entryIndex > latest.at && !entries.slice(entryIndex + 1).some((e) => e.kind === 'assistant') && version ? { ...version, onShow: (i) => void showVersion(i) } : undefined}
          />
        ), { extra: (
          <>
          {entry.contradictionNotice && <p className="turn-notice" role="note">{entry.contradictionNotice}</p>}
          {entry.reviewNotice && <p className="turn-notice" role="note">{entry.reviewNotice}</p>}
          {entry.auditNotice && <p className="turn-notice" role="note">{entry.auditNotice}</p>}
          {entry.pausedNote && <p className="turn-notice" role="note">{entry.pausedNote}</p>}
          {/* R7: next-step options only under the newest reply, and only while nothing is in flight — picking one fills the composer as an editable draft, it never sends. */}
          {entryIndex === entries.length - 1 && !busy && entry.nextSteps && entry.nextSteps.length > 0 && (
            <NextStepChips
              steps={entry.nextSteps}
              onPick={(description) => {
                // After what is already typed, never in its place.
                setInput((typed) => (typed.trim() ? `${typed.trimEnd()}\n${description}` : description))
                composerRef.current?.focus()
              }}
            />
          )}
          </>
        ) })
      case 'stopped':
        return card(entry.id, <div className="app__stopped" role="status">Stopped</div>)
      case 'error':
        return say(entry.id, 'aielia', (
          <ChatMessageBubble
            role="error"
            content={entry.content}
            onRetry={entry.retryable && !busy ? () => handleRetryEntry(entry) : undefined}
            onConnect={entry.connect ? askSetup : undefined}
          />
        ))
      case 'approval':
        return card(entry.id, (
          <ApprovalCard
            pendingMessage={entry.pendingMessage}
            reason={entry.reason}
            riskLevel={entry.riskLevel}
            pendingActionKind={entry.pendingActionKind}
            plannedActions={entry.plannedActions}
            resolution={entry.resolution}
            approveOff={busy}
            denyOff={busy && Boolean(entry.pendingActionId)}
            fullDetail={entry.pendingActionKind === 'write' && entry.pendingActionId ? () => assistantRef.current?.getStagedWriteInFull?.(entry.pendingActionId!) ?? Promise.resolve(undefined) : undefined}
            onApprove={() => handleApprove(entry.id, entry.pendingMessage, entry.pendingActionId)}
            onDeny={() => handleDeny(entry.id, entry.pendingMessage, approvalReasonWithPlan(entry.reason, entry.plannedActions), entry.pendingActionId)}
          />
        ))
      case 'clarification':
        return card(entry.id, (
          <AskQuestionCard
            draftKey={`chat:ask:${entry.pendingClarificationId}`}
            questions={entry.questions}
            resolution={entry.resolution}
            answer={entry.answer}
            busy={busy}
            onSubmit={(response) => handleAskSubmit(entry.id, entry.pendingMessage, entry.pendingClarificationId, response)}
          />
        ))
      case 'escalation':
        return card(entry.id, (
          <EscalationBanner
            reason={entry.reason}
            onRetry={entry.tried || busy ? undefined : () => { setEntries((prev) => prev.map((e) => (e.id === entry.id && e.kind === 'escalation' ? { ...e, tried: true } : e))); handleRetry(entry.pendingMessage, false) }}
            onSettings={entry.reason.includes(RAISE_IN_SETTINGS) ? () => void handleOpenSettings(`input[aria-label="${config.sessionCallLimit === undefined ? 'Session cost limit (USD)' : 'Session call limit'}"]`) : undefined}
          />
        ))
      case 'plan_approval':
        return card(entry.id, (
          <PlanApprovalCard
            draftKey={`chat:plan-approval:${entry.planApprovalId}`}
            planApproval={entry.planApproval}
            resolution={entry.resolution}
            busy={busy}
            onApprove={() => handlePlanApprove(entry.id, entry.pendingMessage, entry.planApprovalId)}
            onApproveTrusted={() => handlePlanApproveTrusted(entry.id, entry.pendingMessage, entry.planApprovalId)}
            onApproveWithEdits={(edits) => handlePlanApproveWithEdits(entry.id, entry.pendingMessage, entry.planApprovalId, edits)}
            onDecline={() => handlePlanDecline(entry.id, entry.pendingMessage, entry.planApprovalId)}
            onViewGraph={planGraphModeEnabled ? () => setPlanVizOpenPersisted(true) : undefined}
          />
        ))
    }
  })
  if (busy && streamingText) say('streaming', 'aielia', <ChatMessageBubble role="assistant" content={streamingText} />)

  // What the turn is doing, as the shared working block says it; the step counter and the plan position are its sentence.
  const step = progress?.planPosition
    // Phase 3.2: a plan-driven turn shows live position instead of the generic step counter for the duration of the run — harness-internal node detail is still available via /why once the turn finishes.
    ? `${progress.planPosition.templateName ?? 'custom plan'} — step ${progress.planPosition.stepIndex} of ${progress.planPosition.stepCount} (${progress.planPosition.completionPct.toFixed(0)}%)${progress.currentNode ? ` — ${nodeDisplayName(progress.currentNode)}` : ''}`
    : progress ? `Step ${progress.stepsUsed} of ${progress.maxSteps}${progress.currentNode ? ` — ${nodeDisplayName(progress.currentNode)}` : ''}` : 'thinking'

  // Where a key is needed, the recorded sample (which works) takes the place of this illustration.
  const demo = showDemo && !keyMissing && entries.length === 0 && conversations.length === 0
  // What comes after the working block: the tool calls made so far and what was sent meanwhile. The example is for a first visit: someone with saved chats has had theirs.
  const afterLines = demo || queuedUserMessages.length > 0 || (busy && liveToolSteps.length > 0) ? (
    <>
      {demo && (
        <li className="app__demo">
          <div className="app__demo-note">{DEMO_NOTE}</div>
          <div className="write__line write__line--you"><ChatMessageBubble role="user" content={DEMO_USER_MESSAGE} /></div>
          <ApprovalCard
            pendingMessage={DEMO_USER_MESSAGE}
            reason={DEMO_APPROVAL_REASON}
            riskLevel="HIGH"
            illustrative
            onApprove={() => setShowDemo(false)}
            onDeny={() => setShowDemo(false)}
          />
        </li>
      )}
      {busy && liveToolSteps.length > 0 && (
        <li className="app__tool-steps">
          {liveToolSteps.map((t, i) => (
            <div key={i} className="app__tool-step">⚙ {t.summary}</div>
          ))}
        </li>
      )}
      {queuedUserMessages.map((m) => (
        <li key={m.id} className="write__line write__line--you">
          <ChatMessageBubble role="user" content={m.content} />
          <div className="app__unsent">
            <span>Queued: not sent yet</span>
            <button type="button" className="write__iconbtn" aria-label="Remove queued message" title="Remove queued message" onClick={() => removeQueued(m.id, m.content)}><Icon d={ICON_PATHS.close} size={16} /></button>
          </div>
        </li>
      ))}
    </>
  ) : undefined

  const inputOff = !goalGraphModeEnabled && busy

  return withWrite(
    <AppShell
      app="chat"
      appSwitch={appSwitch}
      busy={busy}
      store={safeStorage}
      goTo={goTo}
      onTab={(tab) => {
        if (tab === 'settings') void loadDiagnostics().catch(couldNot('read the diagnostics'))
        else if (tab === 'memory') void handleOpenMemory()
        else if (tab === 'goals') void handleOpenGoals()
      }}
      tabs={[{ id: 'chats', label: 'Chats', icon: ICON_PATHS.lines }, { id: 'memory', label: 'Memory', icon: ICON_PATHS.saved }, { id: 'goals', label: 'Goals', icon: ICON_PATHS.check2 }, { id: 'settings', label: 'Settings', icon: SETTINGS_ICON }]}
      mainTab={{ label: 'Chat', icon: ICON_PATHS.comment }}
      panel={panel}
      badge={<span className="app__header-badge" title="Early-stage alpha software — expect rough edges and breaking changes.">Alpha</span>}
      spend={<SpendBadge usd={spend.usd} tokens={spend.tokens} byType={spend.calls ? [{ id: 'chat', usd: spend.usd, calls: spend.calls }] : []} hostName={isTauri() ? 'app' : 'browser'} />}
      actions={<div className="app__header-actions">
        {config.dangerouslySkipPermissions && (
          <button
            type="button"
            className="app__approvals-off"
            title={`Approval prompts are turned off: ${isTauri() ? 'writes run without asking (a system dialog still asks before a shell command, and asked once about writing)' : 'writes and commands run without asking'}. Open Settings to change this.`}
            onClick={() => void handleOpenSettings()}
          >
            Approvals off
          </button>
        )}
        <button type="button" aria-label="New chat" title="New chat" disabled={busy} onClick={handleNewChat}>New chat</button>
        <button type="button" aria-label="Undo last exchange" title="Undo last exchange" disabled={busy || entries.length === 0} onClick={() => void handleUndoLastTurn()}>Undo</button>
        {planGraphModeEnabled && (planGraphSource || activePlanStatus || planState) && (
          <button type="button" className="app__plan-graph-link" onClick={() => setPlanVizOpenPersisted(!planVizOpen)}>Plan graph</button>
        )}
      </div>}
    >
    <div
      className="app app--framed"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => { if (e.dataTransfer.files.length === 0) return; e.preventDefault(); void addFiles(Array.from(e.dataTransfer.files)) }}
    >
      {planGraphModeEnabled && planVizOpen && (
        <PlanVizPanel
          snapshot={planSnapshot}
          fullscreen={planVizFullscreen}
          onToggleFullscreen={() => setPlanVizFullscreenPersisted(!planVizFullscreen)}
          onClose={() => { setPlanVizOpenPersisted(false); document.querySelector<HTMLElement>('.app__plan-graph-link')?.focus() }}
        />
      )}
      {/* The stores fall back to memory when the browser has no database (some private windows): say so, or a reload would look like lost chats. */}
      {!isTauri() && typeof indexedDB === 'undefined' && <div className="app__notice">This browser has no storage for this page, so chats and memory are kept only until you close or reload it.</div>}
      {keyMissing && <KeyNotice onAddKey={askSetup} onSample={() => setSample(true)} />}
      {reminderBar.bar}
      <ChatPane
        className="app__chat"
        shown
        title={title !== undefined && entries.length > 0 ? <EditableText draftKey={`chat:name:${currentId}`} label="Chat name" value={title} onSave={(next) => void handleRename(next)} /> : undefined}
        modelSlot={
          overriddenKeys.has('model') || busy
          ? <span className="write__muted" title="The model that answers">{model || CLI_DEFAULT_LABEL}</span>
          : <ModelPicker label="Model for the chat" value={model} suggestions={config.llmBackend === 'local' ? localModels : suggestedModels(config.llmBackend)} placeholder={CLI_DEFAULT_LABEL} clearable={config.llmBackend !== 'local'} onChange={(m) => saveSettingsOrSay({ model: m || undefined })} />
        }
        head={projects.items.length > 0 && (
          <select className="app__chat-project" aria-label="Project of this chat" title="Project of this chat" value={projects.of[currentId] ?? ''} disabled={busy} onChange={(e) => void keepProjects(fileChat(projects, currentId, e.target.value || undefined))}>
            <option value="">No project</option>
            {projects.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        lines={lines}
        afterLines={afterLines}
        chatId={currentId}
        inputRows={keyMissing ? 1 : undefined}
        followKey={`${streamingText?.length ?? 0}:${liveToolSteps.length}:${queuedUserMessages.length}`}
        emptyText=""
        busy={inputOff}
        progress={busy ? { kind: 'other', plan: { steps: [] }, label: step, stage: 0, startedAt: turnStartedAt ?? Date.now(), longNote: 'This one takes a while.' } : null}
        onStop={stoppable ? () => turnAbortRef.current?.abort() : undefined}
        onStopByKeyboard={() => { toComposer.current = true }}
        toolbar={<>
        {/* Phase 3.2: persistent, visible only while a durable plan is actually active — chat-ui
            had zero plan awareness before this (closes a total gap, not an enhancement). */}
        {activePlanStatus && planState?.mode !== 'drafting' && planState?.mode !== 'awaiting_approval' && activePlanStatus.tasks.some((t) => t.status !== 'COMPLETE') && (
          <div className="app__plan-strip">
            Following plan: {activePlanStatus.templateName ?? 'custom plan'} — step{' '}
            {activePlanStatus.tasks.filter((t) => t.status === 'COMPLETE').length + 1} of {activePlanStatus.tasks.length}{' '}
            ({activePlanStatus.completionPct.toFixed(0)}%)
          </div>
        )}
        {/* P7 of the internal plan — persistent banner while exclusively
            drafting or staged for approval (P1/P2), distinct from app__plan-strip above (which only
            ever shows an already-*active*, executing plan). The awaiting_approval step already gets
            its own full PlanApprovalCard in the message list above, so this banner stays terse there
            and only carries the full live-draft summary (rationale/reviewNotes) while drafting. */}
        {planState && (planState.mode === 'drafting' || planState.mode === 'awaiting_approval') && (
          <div className="plan-mode-banner">
            {planState.mode === 'drafting' ? (
              <>
                Drafting a plan{planState.templateName ? ` — ${planState.templateName}` : ''}
                {planState.rationale ? `: ${planState.rationale}` : ''} ({planState.tasks.length} task
                {planState.tasks.length === 1 ? '' : 's'} so far) — refine it below, or start a new conversation to stop.
              </>
            ) : (
              'Plan staged for approval — see the approval card above.'
            )}
          </div>
        )}
        {undoNotice && <div className="app__notice" role="status">{undoNotice}</div>}
        {shellNotice && <div className="app__notice" role="status">{shellNotice}</div>}
        {editing && (
          <div className="app__editing" role="status">
            Editing your last message: sending replaces it and its reply. <button type="button" className="write__link" onClick={() => { cancelEdit(); composerRef.current?.focus() }}>Cancel</button>
          </div>
        )}
        {commands.list}
        <AttachmentChips files={files} pictures={pictures} onRemove={(i) => { setFiles((prev) => prev.filter((_, at) => at !== i)); keepAtChips(i) }} onRemovePicture={(i) => { setPictures((prev) => prev.filter((_, at) => at !== i)); keepAtChips(files.length + i) }} />
        {(reading || fileNotes.length > 0) && <div className="app__notice" role="status">{reading ? 'Reading the file…' : fileNotes.join(' ')}</div>}
        <input ref={filePickerRef} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        </>}
        input={input}
        onInput={setInput}
        inputRef={composerRef}
        inputDisabled={inputOff}
        inputPlaceholder={keyMissing ? 'Add your key…' : planState?.mode === 'drafting' ? 'Refine the plan…' : 'Message Aielia…'}
        onInputKeyDown={handleComposerKeyDown}
        onInputPaste={(e) => { const pasted = Array.from(e.clipboardData.files); if (pasted.length > 0) { e.preventDefault(); void addFiles(pasted) } }}
        onDropFiles={(dropped) => void addFiles(dropped)}
        filesOnlyDrop
        leading={<button type="button" className="write__iconbtn app__attach" aria-label="Attach files" title={modelAcceptsImages(config.llmBackend, config.model) ? 'Attach files (text, PDF, Word or pictures)' : 'Attach files (text, PDF or Word)'} onClick={() => filePickerRef.current?.click()}><Icon d={ICON_PATHS.attach} /></button>}
        mode={{
          value: chatMode,
          options: CHAT_MODES.options,
          hints: CHAT_MODES.hints,
          onChange: (value) => { const next = chatModeOf(value) === 'answer' ? 'answer' : 'auto'; setChatMode(next); keepChatMode(next) },
          help: <Hint text={CHAT_MODES.hints[chatMode]!} />,
        }}
        sendLabel={keyMissing ? 'Add your key' : undefined}
        canSend={keyMissing || (!inputOff && !reading && (input.trim() !== '' || files.length > 0 || pictures.length > 0))}
        hideSend={busy && stoppable && !goalGraphModeEnabled}
        onSend={submitMessage}
      />
    </div>
    </AppShell>
  )
}
