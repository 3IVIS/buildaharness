import { Fragment, useEffect, useMemo, useReducer, useRef, useState, lazy, Suspense } from 'react'
import { downloadBlob } from './download-blob'
import { rememberUserUrls } from './user-urls'
import { createWebTools } from './web-context'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { SiteNav } from './components/SiteNav'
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
  presentTurnResult,
  DEFAULT_ESCALATION_REASON,
  parseProjectCommand,
  parseEmailCommand,
  formatEmailCommand,
  parseUndoActionCommand,
  formatUndoLogListing,
  formatMemoryExport,
  defaultMemoryExportFilename,
  formatSpendCapStatus,
  DESKTOP_FEATURES,
  WEB_FEATURES,
  planUndo,
  formatTranscriptMarkdown,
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
  TERMS_URL,
  PRIVACY_URL,
  AI_DISCLOSURE,
} from '@buildaharness/aielia'
import {
  FileSystemAdapter,
  FileSystemExperienceStore,
  formatElapsed,
  isFirstRun as sharedIsFirstRun,
  newId,
  readFlagPref,
  rememberedId,
  accumulateUsage,
  initialLiveTurn,
  liveTurnReducer,
  resolveEntry,
  removeUndoneEntries,
  restoredEntries,
  decideSubmit,
  splitCommand,
  settingsSaveTiming,
  mergeQueuedSettings,
  declineHandling,
  enqueueMessage,
  planTurnEnd,
  retryFields,
  turnEntryFor,
  gatherHealthChecks,
  isReplyEntry,
  loadMemoryPanelData,
  memoryPanelActions,
  loadDiagnosticsData,
  writeFlagPref,
  type ILLMClient,
  type TokenUsage,
} from '@buildaharness/runtime'
import { TauriClaudeCliLLMClient } from './tauri-claude-cli-llm-client'
import { tauriExecuteShellCommand } from './tauri-shell-executor'
import { chooseWorkspaceDirectory, resolveWorkspaceRoot, syncShellEnabled, type WorkspaceInfo } from './tauri-host-settings'
import { ChatMessageBubble, ExplainBubble } from './components/ChatMessageBubble'
import { explainInputFromEntries } from './explain-input'
import { ApprovalCard } from './components/ApprovalCard'
import { AskQuestionCard } from './components/AskQuestionCard'
import { PlanVizPanel } from './components/PlanVizPanel'
import { PlanApprovalCard } from './components/PlanApprovalCard'
import { EscalationBanner } from './components/EscalationBanner'
import { deleteChatData } from './delete-chat-data'
import { CHAT_KEY } from './shared-settings'
import { SettingsScreen } from './components/SettingsScreen'
import { SetupWizard } from './components/SetupWizard'
import { KeyNotice } from './components/KeyNotice'
// Loaded when Write is opened, so the chat does not carry it.
const WriteHost = lazy(() => import('./write/WriteHost'))
// Email is a third lazy screen, loaded the same way.
const EmailHost = lazy(() => import('./email/EmailHost'))
import { isKeyMissing, requiresOwnKey } from './key-gate'
import { SearchPanel } from './components/SearchPanel'
import { GoalsPanel } from './components/GoalsPanel'
import { MemoryPanel, type MemoryPanelData } from './components/MemoryPanel'
import { NextStepChips } from './components/NextStepChips'
import { BrowserConfigStore } from './browser-config-store'
import { seedChatFromWrite } from './shared-settings'
import { AppSwitcher } from './components/AppSwitcher'
import { appSwitchHandler, availableApps } from './app-switch'
import { TauriConfigStore } from './tauri-config-store'
import { envOverridesFromImportMetaEnv, llmBackendFromEnvValue, splitBuildDefaults } from './browser-config'
import { applyBrowserLayerSettings } from './layer-env'
import { getAssistantTestHooks } from './assistant-test-hooks'
import { DEMO_USER_MESSAGE, DEMO_APPROVAL_REASON, DEMO_NOTE } from './demo-seed'
import { checkWebSearchReachable, checkClaudeAvailable, checkWorkspaceConfigured, checkDataDirWritable } from './gui-doctor-checks'
import type { ChatEntry } from './types'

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

// `localStorage` is reached inside each call: it can throw (private mode, quota, no window), and the shared helpers then fall back (drawer closed/docked, a fresh id).
const browserStore = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }

const readPlanVizPref = (key: string): boolean => readFlagPref(browserStore, key)
const writePlanVizPref = (key: string, value: boolean): void => writeFlagPref(browserStore, key, value)

const SESSION_ID_KEY = 'aielia.sessionId'

const rememberedSessionId = (): string => rememberedId(browserStore, SESSION_ID_KEY)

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
 * On desktop it is @tauri-apps/plugin-http's fetch (a request made from Rust): the webview's CSP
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
 * `onHost`). Without a chosen folder the workspace is the monorepo root (dev fallback). shellTools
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
  onHost?.({ workspace, shellDeclined: requested.enableShell && !enableShell })
  const config = { ...requested, enableShell }
  const workspaceRoot = workspace.root
  const workspaceBackend = createTauriWorkspaceFsBackend()
  // The webview's CSP blocks the global fetch to remote hosts, so LLM calls go through the Rust-side HTTP plugin (scoped by the http:default capability).
  const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http')

  return PersonalAssistant.create(
    buildAssistantOptions(config, {
      llmClient: createLlmClient(config, { isDesktop: true, fetchImpl: tauriFetch }),
      workspaceRoot,
      features: DESKTOP_FEATURES,
      memory: new FileSystemAdapter({ backend, baseDir, namespace: 'transcripts' }),
      experienceStore: await FileSystemExperienceStore.create({ backend, baseDir, namespace: 'experience' }),
      checkpointStore: new FileSystemAdapter({ backend, baseDir, namespace: 'checkpoints' }),
      fileTools: { backend: workspaceBackend, workspaceRoot },
      webTools: config.enableWeb ? await createWebTools(config, true) : undefined,
      shellTools: config.enableShell
        ? { backend: workspaceBackend, workspaceRoot, timeoutMs: config.shellTimeoutMs, executeCommand: tauriExecuteShellCommand }
        : undefined,
      onDebugLog: debugLog,
    }),
  )
}

async function buildAssistant(config: AssistantConfig, onHost?: (host: DesktopHost) => void): Promise<PersonalAssistant> {
  if (isTauri()) return createTauriBackedAssistant(config, onHost)
  // Test-only (phase B1): an injected in-memory FsBackend so the tool loop actually runs in a
  // plain-browser E2E turn. `getAssistantTestHooks()` is null in any production build.
  const testFsBackend = getAssistantTestHooks()?.makeFsBackend
  return PersonalAssistant.create(
    buildAssistantOptions(config, {
      llmClient: createLlmClient(config, { isDesktop: false }),
      features: WEB_FEATURES,
      // No fileTools/shellTools in a plain browser build (no filesystem/process access at all); the test hook injects an in-memory backend.
      fileTools: testFsBackend ? { backend: testFsBackend(), workspaceRoot: '/workspace' } : undefined,
      webTools: config.enableWeb ? await createWebTools(config, false) : undefined,
      onDebugLog: debugLog,
    }),
  )
}

/** The CLI refuses to start on a spend limit that is not a positive number (it would never be reached); the apps do the same. Returns the message, or undefined when the limits are usable. */
function spendLimitProblem(config: AssistantConfig): string | undefined {
  const problems = findInvalidNumericSettings(config, 'vite', ['sessionCostLimitUsd', 'sessionCallLimit'])
  return problems.length > 0 ? `${problems.join(' ')} Fix it under Settings → Limits (empty means no limit).` : undefined
}

export function App(): React.JSX.Element {
  const [entries, setEntries] = useState<ChatEntry[]>([])
  // First-load risk-gate illustration for the hosted browser trial — shown only in a plain
  // browser tab (never the desktop build) and only until the visitor sends their own first
  // message or starts a new chat. Kept separate from `entries` so Export/Undo stay disabled
  // and its card never collides with a real approval card. See demo-seed.ts.
  const [showDemo, setShowDemo] = useState<boolean>(() => !isTauri())
  const [input, setInput] = useState('')
  // A short confirmation after Undo (the removed exchange just vanishes from the screen, which read as "nothing happened"); clears itself.
  const [undoNotice, setUndoNotice] = useState<string | null>(null)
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
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  // Settings saved while a turn runs wait here and are applied the moment it ends (rebuilding the assistant mid-turn would pull it out from under the turn).
  const queuedSettingsRef = useRef<Partial<AssistantConfig> | null>(null)
  const [view, setView] = useState<'chat' | 'settings' | 'search' | 'goals' | 'memory' | 'write' | 'email'>('chat')
  // First-launch setup wizard: true once the config load finds nothing configured (no persisted
  // backend/key and nothing pinned by a build-time var, so hosted/self-hosted builds skip it).
  const [needsSetup, setNeedsSetup] = useState(false)
  // Optimistic default so Settings is usable immediately — refreshed to the real persisted
  // value once createConfigStore().load() resolves, a moment later (see the mount effect).
  // Build-time overrides, plus (desktop only) ASSISTANT_LLM_BACKEND once the mount effect has read it from the host process.
  const envOverridesRef = useRef<Partial<AssistantConfig>>(envOverrides)
  const initialResolved = resolveConfig(envDefaults, envOverrides)
  const [config, setConfig] = useState<AssistantConfig>(initialResolved.config)
  const [overriddenKeys, setOverriddenKeys] = useState<ReadonlySet<keyof AssistantConfig>>(initialResolved.overriddenKeys)
  // Phase 8 of plans/hierarchical_goal_tree_and_steering_plan.html — now derived from the same
  // resolved AssistantConfig every other flag reads (env override > persisted > default), so
  // `/config set goalGraphMode enabled` (via SettingsScreen) takes effect without a rebuild, same
  // as oneLoopMode/askMode/planMode. Before this phase this was a module-level constant read
  // straight off import.meta.env (Phase 3's deliberate S0 shape — see goal-graph-flag.ts's doc
  // comment). Default OFF: the composer/Send button stay disabled while busy, byte-identical to
  // today (INV-43).
  const goalGraphModeEnabled = isGoalGraphEnabled(config.goalGraphMode)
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
  const configStoreRef = useRef<ConfigStore | null>(null)
  // Why there is no assistant when a saved spend limit is unusable (see spendLimitProblem).
  const configProblemRef = useRef<string | undefined>(undefined)
  // Message-level approvals declined while a turn was running: recorded when it ends, so the pair never lands inside that turn's own messages.
  const pendingDeclinesRef = useRef<{ message: string; reason: string }[]>([])
  const [layerPins, setLayerPins] = useState<ReadonlySet<string>>(new Set())
  // One conversation per install: the id is remembered so a reload (or reopening the app) shows the chat again instead of starting a new, empty one. "New chat" clears this session's data, it does not need a new id.
  const sessionIdRef = useRef(rememberedSessionId())
  const bottomRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const headerMoreRef = useRef<HTMLDivElement>(null)
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false)

  // 'system' (or unset) leaves data-theme off so index.css follows prefers-color-scheme.
  useEffect(() => {
    const root = document.documentElement
    if (config.theme === 'dark' || config.theme === 'light') root.setAttribute('data-theme', config.theme)
    else root.removeAttribute('data-theme')
  }, [config.theme])

  // Narrow-window "⋯" menu: close on Escape or a click outside it.
  useEffect(() => {
    if (!headerMenuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHeaderMenuOpen(false)
    }
    const onPointerDown = (event: MouseEvent) => {
      if (headerMoreRef.current && !headerMoreRef.current.contains(event.target as Node)) setHeaderMenuOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [headerMenuOpen])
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
    if (!assistant) return
    setMemoryPanelData(await loadMemoryPanelData(assistant, sessionIdRef.current))
  }

  async function handleOpenMemory(): Promise<void> {
    setView('memory')
    setMemoryPanelData(null)
    setMemoryPanelMessage(null)
    await loadMemoryPanel()
  }

  /** Runs one Memory-panel action against the shared PersonalAssistant method (no logic of its own), shows its result line, then reloads the lists. */
  async function runMemoryAction(action: (assistant: PersonalAssistant) => Promise<string>): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    setMemoryPanelBusy(true)
    try {
      setMemoryPanelMessage(await action(assistant))
      await loadMemoryPanel()
    } finally {
      setMemoryPanelBusy(false)
    }
  }

  const memoryActions = (a: PersonalAssistant) => memoryPanelActions<Awaited<ReturnType<PersonalAssistant['exportMemory']>>, MemoryWriteMode>(a, () => sessionIdRef.current)
  const keepMemoryMode = async (mode: MemoryWriteMode): Promise<void> => {
    await configStoreRef.current?.save({ memoryWriteMode: mode })
    setConfig((prev) => ({ ...prev, memoryWriteMode: mode }))
  }
  const saveMemoryExport = (data: Parameters<typeof formatMemoryExport>[0]): void => downloadBlob(new Blob([formatMemoryExport(data)], { type: 'application/json' }), defaultMemoryExportFilename())

  const memoryPanelHandlers = {
    onConfirm: (selector: string) => void runMemoryAction((a) => memoryActions(a).confirm(selector)),
    onReject: (selector: string) => void runMemoryAction((a) => memoryActions(a).reject(selector)),
    onForget: (selector: string, erase?: boolean) => void runMemoryAction((a) => memoryActions(a).forget(selector, erase)),
    onUndo: (seq: number) => void runMemoryAction((a) => memoryActions(a).undo(seq)),
    onForgetArchived: (selector: string) => void runMemoryAction((a) => memoryActions(a).forgetArchived(selector)),
    onAcceptProposal: (selector: string) => void runMemoryAction((a) => memoryActions(a).acceptProposal(selector)),
    onDismissProposal: (selector: string) => void runMemoryAction((a) => memoryActions(a).dismissProposal(selector)),
    onRestoreArchived: (selector: string) => void runMemoryAction((a) => memoryActions(a).restoreArchived(selector)),
    onForgetDigests: (id?: string) => void runMemoryAction((a) => memoryActions(a).forgetDigests(id)),
    // The Memory panel's counterpart of /memory export: the same JSON, as a download (D4).
    onExport: () => void runMemoryAction((a) => memoryActions(a).exportMemory(saveMemoryExport)),
    onConsolidate: () => void runMemoryAction((a) => memoryActions(a).consolidate()),
    onSetEnabled: (enabled: boolean) => void runMemoryAction((a) => memoryActions(a).setEnabled(enabled)),
    onSetMode: (mode: MemoryWriteMode) => void runMemoryAction((a) => memoryActions(a).setMode(mode, keepMemoryMode)),
  }

  async function handleOpenSettings(): Promise<void> {
    setView('settings')
    void loadDiagnostics()
  }

  /** Cross-session transcript search (GUI equivalent of the CLI's /search) — see SearchPanel.tsx's doc comment. Returns no results rather than throwing while the assistant is still starting up, same "still starting up" grace every other assistant-backed handler here gives. */
  async function handleSearchTranscript(query: string): Promise<TranscriptSearchHit[]> {
    const assistant = assistantRef.current
    if (!assistant) return []
    return assistant.searchTranscript(query)
  }

  /** GUI equivalent of the CLI's /goals (R5, "Visibility") — see GoalsPanel.tsx's doc comment. Resets to the loading state on every open rather than showing stale data from a prior open, then populates from the same getGoalGraphState() query layer the CLI reads through. */
  async function handleOpenGoals(): Promise<void> {
    setView('goals')
    setGoalGraphState(null)
    const assistant = assistantRef.current
    if (!assistant) return
    setGoalGraphState(await assistant.getGoalGraphState(sessionIdRef.current))
  }

  async function refreshPlanGraph(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    setPlanGraphSource(await assistant.getPlanGraph(sessionIdRef.current))
  }

  function setPlanVizOpenPersisted(open: boolean): void {
    setPlanVizOpen(open)
    writePlanVizPref(PLAN_VIZ_OPEN_KEY, open)
    if (open) void refreshPlanGraph()
  }

  function setPlanVizFullscreenPersisted(fullscreen: boolean): void {
    setPlanVizFullscreen(fullscreen)
    writePlanVizPref(PLAN_VIZ_FULLSCREEN_KEY, fullscreen)
  }

  /** Browser only: wipes everything the chat keeps in this browser, then reloads into a fresh start. */
  async function handleDeleteAllData(): Promise<void> {
    if (!window.confirm('Delete everything Aielia keeps in this browser? That is the conversation, what it remembers about you, your settings and your keys. Articles in Aielia Write are kept. This cannot be undone.')) return
    try { await assistantRef.current?.clearSession(sessionIdRef.current) } catch { /* the databases are removed next anyway */ }
    await deleteChatData({ localKeys: [CHAT_KEY, SESSION_ID_KEY, PLAN_VIZ_OPEN_KEY, PLAN_VIZ_FULLSCREEN_KEY] })
    window.location.reload()
  }

  /** GUI equivalent of /clear — ends the conversation and resets every piece of derived UI state alongside it, so nothing shows stale data for the fresh session. */
  async function handleClearConversation(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    await assistant.clearSession(sessionIdRef.current)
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

  /** GUI equivalent of /export — downloads the transcript as a markdown file via a throwaway Blob URL (works the same in a plain browser tab and inside the Tauri webview, so desktop doesn't need a separate native-save-dialog path). */
  async function handleExportTranscript(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    const transcript = await assistant.getTranscript(sessionIdRef.current)
    if (transcript.length === 0) return
    downloadBlob(new Blob([formatTranscriptMarkdown(transcript)], { type: 'text/markdown' }), defaultExportFilename())
  }

  /**
   * GUI equivalent of /undo — peeks the transcript before calling undoLastTurn to know which
   * UI entries correspond to what just got removed (planUndo, shared with the CLI's /undo, decides whether anything is there to remove): a completed
   * turn's last 'assistant' entry and the 'user' entry immediately before it, or — if the turn
   * was still awaiting approval — just the last 'approval' entry (no reply was ever appended).
   */
  async function handleUndoLastTurn(): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) return
    const transcriptBefore = await assistant.getTranscript(sessionIdRef.current)
    const plan = planUndo(transcriptBefore)
    if (plan.nothingToUndo) return
    const { wasPendingApproval } = plan

    const result = await assistant.undoLastTurn(sessionIdRef.current)
    if (!result.undone) return
    setUndoNotice(wasPendingApproval ? 'Removed the request that was waiting for approval.' : 'Removed the last exchange (your message and the reply).')
    setTimeout(() => setUndoNotice(null), 5000)

    setEntries((prev) => removeUndoneEntries(prev, wasPendingApproval))
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const store = await createConfigStore()
      const persisted = await store.load()
      if (isTauri()) {
        try {
          const envBackend = await invoke<string | null>('get_env_llm_backend')
          envOverridesRef.current = { ...envOverrides, ...llmBackendFromEnvValue(envBackend) }
        } catch (err) {
          console.warn('Could not read ASSISTANT_LLM_BACKEND from the host environment:', err)
        }
      }
      const resolved = resolveConfig({ ...envDefaults, ...persisted }, envOverridesRef.current)
      if (cancelled) return
      configStoreRef.current = store
      setConfig(resolved.config)
      setOverriddenKeys(resolved.overriddenKeys)
      setLayerPins(applyBrowserLayerSettings(resolved.config.layers))
      if (store instanceof TauriConfigStore) setApiKeyMigrationNotice(store.consumeMigrationNotice())
      setNeedsSetup(isFirstRun(persisted, new Set([...resolved.overriddenKeys, ...envDefaultKeys])))
      configProblemRef.current = spendLimitProblem(resolved.config)
      if (configProblemRef.current) {
        const content = configProblemRef.current
        setEntries((prev) => [...prev, { id: newId(), kind: 'error', content, retryable: false, retryMessage: '', retryApproved: false }])
        return
      }
      const assistant = await buildAssistant(resolved.config, applyDesktopHost)
      if (!cancelled) {
        assistantRef.current = assistant
        // Show the stored conversation again after a reload (text only: approval cards and run details are not stored in the transcript).
        try {
          const stored = restoredEntries(await assistant.getTranscript(sessionIdRef.current), (kind, content): ChatEntry => ({ id: newId(), kind, content }))
          if (!cancelled && stored.length > 0) {
            setShowDemo(false)
            setEntries((prev) => (prev.length > 0 ? prev : stored))
          }
        } catch (err) {
          console.warn('Could not restore the earlier conversation:', err)
        }
        // Plan graph: pick up a plan persisted by an earlier session so the header button/drawer reflect it.
        if (isPlanGraphEnabled(resolved.config.planGraphMode)) setPlanGraphSource(await assistant.getPlanGraph(sessionIdRef.current))
      }
    })()
    return () => { cancelled = true }
  }, [])

  async function handleSaveSettings(patch: Partial<AssistantConfig>): Promise<void> {
    const store = configStoreRef.current
    if (!store) return
    if (settingsSaveTiming({ turnRunning: turnAbortRef.current !== null, busy }) === 'queue') {
      queuedSettingsRef.current = mergeQueuedSettings(queuedSettingsRef.current, patch)
      setView('chat')
      return
    }
    await store.save(patch)
    const persisted = await store.load()
    const resolved = resolveConfig({ ...envDefaults, ...persisted }, envOverridesRef.current)
    setConfig(resolved.config)
    setOverriddenKeys(resolved.overriddenKeys)
    // Before the rebuild: layers read their flags per turn, but a hook wired at build time must see the new choice too.
    setLayerPins(applyBrowserLayerSettings(resolved.config.layers))
    configProblemRef.current = spendLimitProblem(resolved.config)
    if (configProblemRef.current) {
      const content = configProblemRef.current
      setEntries((prev) => [...prev, { id: newId(), kind: 'error', content, retryable: false, retryMessage: '', retryApproved: false }])
    }
    assistantRef.current = configProblemRef.current ? null : await buildAssistant(resolved.config, applyDesktopHost)
    setNeedsSetup(false)
    setView('chat')
  }

  /** Shows what the host allows; a declined shell request also turns the setting off, so it is not asked again at every start. */
  function applyDesktopHost({ workspace, shellDeclined }: DesktopHost): void {
    setActiveWorkspace(workspace)
    if (!shellDeclined) return
    setConfig((prev) => ({ ...prev, enableShell: false }))
    void configStoreRef.current?.save({ enableShell: false })
  }

  useEffect(() => {
    if (!isTauri()) return
    void import('@tauri-apps/api/app').then((m) => m.getVersion()).then(setAppVersion, () => undefined)
  }, [])

  useEffect(() => {
    if (turnStartedAt === null) return
    setElapsedSeconds(0)
    const timer = setInterval(() => setElapsedSeconds(Math.floor((Date.now() - turnStartedAt) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [turnStartedAt])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [entries])

  async function runTurn(
    message: string,
    approved: boolean,
    pendingActionId?: string,
    pendingClarificationId?: string,
    clarificationAnswer?: AskResponse,
    planApprovalId?: string,
    planDecision?: PlanDecision,
    planEdits?: PlanApprovalEdits,
  ): Promise<void> {
    const assistant = assistantRef.current
    if (!assistant) {
      setEntries((prev) => [
        ...prev,
        {
          id: newId(),
          kind: 'error',
          content: configProblemRef.current ?? 'Aielia is still starting up — try again in a moment.',
          ...retryFields(message, approved, pendingActionId),
        },
      ])
      return
    }

    rememberUserUrls(message)
    const abort = new AbortController()
    turnAbortRef.current = abort
    dispatchLive({ type: 'start', stoppable: !pendingActionId, at: Date.now() })
    const toolSteps: AssistantToolStep[] = []
    try {
      const result = await assistant.turn(message, {
        signal: abort.signal,
        sessionId: sessionIdRef.current,
        approved,
        pendingActionId,
        pendingClarificationId,
        clarificationAnswer,
        planApprovalId,
        planDecision,
        planEdits,
        onProgress: (p) => {
          dispatchLive({ type: 'progress', progress: p })
          if (p.planTasks) setLivePlanTasks(p.planTasks)
        },
        onToken: (token) => dispatchLive({ type: 'token', token }),
        onToolStep: (step) => {
          toolSteps.push(step)
          dispatchLive({ type: 'step', step })
        },
        // Phase 4 — passed unconditionally, as the CLI does (platform plumbing: the channel is this
        // surface's own, the absorption logic is in assistant.turn()), since with
        // goalGraphModeEnabled false the composer stays disabled while busy (see the JSX below)
        // so nothing ever reaches steeringChannelRef in the first place (INV-43).
        steeringChannel: steeringChannelRef.current,
      })
      // P7: refresh the persistent plan-mode banner state after every turn (drafting/
      // awaiting_approval/active/none) — independent of which status branch below fires.
      void assistant.getPlanState(sessionIdRef.current).then(setPlanState)
      // Plan graph: the turn is over, so the persisted record is now authoritative — drop the live overlay and re-query.
      if (planGraphModeEnabled) {
        setLivePlanTasks([])
        void refreshPlanGraph()
      }

      // What to show is decided once, in turn-presentation.ts (the CLI prints the same decision); this only renders it.
      const shown = presentTurnResult(result)
      const draft = turnEntryFor(shown, message, { result, toolSteps, memoryInjection: assistant.getLastMemoryInjection(), defaultEscalationReason: DEFAULT_ESCALATION_REASON })
      setEntries((prev) => [...prev, { id: newId(), ...draft } as ChatEntry])
      if (isReplyEntry(shown)) {
        setActivePlanStatus(result.planStatus)
        if (result.usage) {
          const withCost = priceUsage(result.usage)
          setLastTurnUsage(withCost)
          setSessionUsage((prev) => accumulateUsage(prev, withCost))
        } else {
          setLastTurnUsage(undefined)
        }
      }
    } catch (err) {
      // classifyError maps to friendly copy for the UI, which is often too coarse to debug
      // from — the raw error (and on desktop, invoke() rejections carry only a string with
      // no code/name) is otherwise never surfaced anywhere, not even devtools. Log it.
      console.error('[assistant turn failed]', err)
      const { message: errorMessage, retryable } = classifyError(err, config.llmBackend)
      setEntries((prev) => [...prev, { id: newId(), kind: 'error', content: errorMessage, ...retryFields(message, approved, pendingActionId), retryable }])
    } finally {
      turnAbortRef.current = null
      dispatchLive({ type: 'end' })
      // What was held back while the turn ran is released now (the reply entry is already queued above, so these land after it).
      const end = planTurnEnd({ queuedMessages: queuedUserMessagesRef.current, declines: pendingDeclinesRef.current.splice(0), settings: queuedSettingsRef.current, steeringEnabled: goalGraphModeEnabled })
      if (end.releaseQueued.length > 0) {
        queuedUserMessagesRef.current = []
        setQueuedUserMessages([])
        setEntries((prev) => [...prev, ...end.releaseQueued.map((m) => ({ id: m.id, kind: 'user' as const, content: m.content }))])
      }
      for (const declined of end.recordDeclines) void recordDecline(declined.message, declined.reason)
      queuedSettingsRef.current = null
      if (end.applySettings) void handleSaveSettings(end.applySettings)
      // R1 (mid-task steering, Phase 3) + Phase 4 — assistant.turn() above now absorbs queued
      // steering messages in real time via checkCallerUpdates, re-enqueueing onto
      // steeringChannelRef anything it didn't get around to this turn (see
      // TurnOptions.steeringChannel's doc comment). This drain is the backstop for exactly that
      // leftover case — same shape as cli.ts's dispatchOne `finally`, dispatched as ordinary
      // follow-up turns in arrival order rather than left queued indefinitely.
      if (end.drainSteering) void drainSteeringChannel()
    }
  }

  async function drainSteeringChannel(): Promise<void> {
    for (const event of steeringChannelRef.current.poll()) {
      await runTurn(event.message, false)
    }
  }

  /** The composer is emptied (and shrunk back) once its text has been taken as a command or a message; the first-load illustration is done with. */
  function clearComposer(): void {
    setShowDemo(false)
    setInput('')
    if (composerRef.current) composerRef.current.style.height = 'auto'
  }

  /** /why, /layers, /sources, /steps and /plan: answered from the last turn on screen with the CLI's own text (run-explain.ts), never sent to the model. Returns whether `message` was one. */
  function showExplanation(message: string): boolean {
    if (!(EXPLAIN_COMMANDS as readonly string[]).includes(message.trim())) return false
    clearComposer()
    void (async () => {
      // /plan with no drafted plan says whether the request was worked as tracked goal tasks, which needs the goal graph (the CLI reads the same query).
      const needsGoals = message.trim() === '/plan' && !activePlanStatus
      const goalGraph = needsGoals ? await assistantRef.current?.getGoalGraphState(sessionIdRef.current) : undefined
      const lines = explainCommand(message, explainInputFromEntries(entries, { memoryInjection: assistantRef.current?.getLastMemoryInjection(), planStatus: activePlanStatus, goalGraph }))
      if (lines) setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command: message.trim(), lines }])
    })()
    return true
  }

  /** /project [name | clear]: parsing and wording are the CLI's (project-command.ts); the choice is saved like any Settings change, which rebuilds the assistant. Returns whether `message` was one. */
  function handleProjectCommand(message: string): boolean {
    const { command, args } = splitCommand(message)
    if (command !== '/project') return false
    const parsed = parseProjectCommand(args, assistantRef.current?.getActiveProject())
    clearComposer()
    setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command: message.trim(), lines: [parsed.message] }])
    if (parsed.kind === 'set') void handleSaveSettings({ activeProject: parsed.project })
    else if (parsed.kind === 'clear') void handleSaveSettings({ activeProject: undefined })
    return true
  }

  /** /email <subcommand>: parsing and wording are shared with the CLI (email-command.ts). Returns whether `message` was one. */
  function handleEmailCommand(message: string): boolean {
    const { command, args } = splitCommand(message)
    if (command !== '/email') return false
    clearComposer()
    setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command: message.trim(), lines: formatEmailCommand(parseEmailCommand(args), false) }])
    return true
  }

  /** /undo-action [id]: lists revertible edits, or stages a revert that goes through the ordinary approval card (and resumes like any staged action). Parsing and listing text are the CLI's. Returns whether `message` was one. */
  function handleUndoActionCommand(message: string): boolean {
    const { command, args } = splitCommand(message)
    if (command !== '/undo-action') return false
    clearComposer()
    const show = (lines: string[]): void => setEntries((prev) => [...prev, { id: newId(), kind: 'explain', command: message.trim(), lines }])
    const assistant = assistantRef.current
    if (!assistant) {
      show(['Aielia is still starting up — try again in a moment.'])
      return true
    }
    void (async () => {
      const parsed = parseUndoActionCommand(args)
      // A plain browser tab has no file tools, so the list is empty and says there is nothing to revert.
      if (parsed.kind === 'list') return show(formatUndoLogListing(await assistant.listUndoLogEntries()).split('\n'))
      const staged = await assistant.stageUndoAction(parsed.id)
      if (staged.status === 'error') return show([`✗ ${staged.message}`])
      setEntries((prev) => [
        ...prev,
        { id: newId(), kind: 'approval', pendingMessage: '', reason: staged.reason, pendingActionId: staged.pendingActionId, pendingActionKind: 'revert' },
      ])
    })()
    return true
  }

  function submitMessage(): void {
    const message = input.trim()
    if (showExplanation(message)) return
    if (handleProjectCommand(message)) return
    if (handleEmailCommand(message)) return
    if (handleUndoActionCommand(message)) return
    const decision = decideSubmit({ message, keyMissing, busy, steeringEnabled: goalGraphModeEnabled })
    if (decision === 'need_setup') {
      setNeedsSetup(true)
      return
    }
    if (decision === 'ignore') return
    if (decision === 'queue') {
      // Composer/Send only stay enabled while busy when goalGraphModeEnabled (see the JSX below).
      steeringChannelRef.current.enqueue(message)
      setInput('')
      if (composerRef.current) composerRef.current.style.height = 'auto'
      queuedUserMessagesRef.current = enqueueMessage(queuedUserMessagesRef.current, { id: newId(), content: message })
      setQueuedUserMessages(queuedUserMessagesRef.current)
      return
    }
    setShowDemo(false)
    setInput('')
    // The composer's height was grown by handleComposerInput as the user typed multiple
    // lines — reset it here rather than waiting for the now-empty value to reflow next paint.
    if (composerRef.current) composerRef.current.style.height = 'auto'
    setEntries((prev) => [...prev, { id: newId(), kind: 'user', content: message }])
    void runTurn(message, false)
  }

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault()
    submitMessage()
  }

  /** Enter submits (matching the old single-line <input>'s behavior); Shift+Enter inserts a real newline, which a plain <input> can never hold — see the <textarea> below. */
  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitMessage()
    }
  }

  /** Auto-grows the composer with content (capped by CSS max-height, which then scrolls) instead of hiding wrapped/newline text in a fixed-height box. */
  function handleComposerInput(e: React.ChangeEvent<HTMLTextAreaElement>): void {
    setInput(e.target.value)
    e.target.style.height = 'auto'
    e.target.style.height = `${e.target.scrollHeight}px`
  }

  function handleApprove(entryId: string, pendingMessage: string, pendingActionId?: string): void {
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
    setEntries((prev) => resolveEntry(prev, entryId, 'approval', { resolution: 'denied' }))
    // The message-level risk gate (no pendingActionId) never re-enters turn() on decline; it is
    // only recorded. A staged write/shell/batch-research action is different: it must
    // resume via turn({approved: false, pendingActionId}) to actually discard it (batch also needs
    // this to get back the real "here's what I found before stopping" reply) — without this call,
    // Deny only changed local UI state and left the staged action to rot, never applied or
    // discarded (T8).
    const handling = declineHandling({ pendingActionId, turnRunning: turnAbortRef.current !== null })
    if (handling === 'resume') void runTurn(pendingMessage, false, pendingActionId)
    else if (handling === 'defer_record') pendingDeclinesRef.current.push({ message: pendingMessage, reason })
    else void recordDecline(pendingMessage, reason)
  }

  function handleRetry(message: string, approved: boolean, pendingActionId?: string): void {
    void runTurn(message, approved, pendingActionId)
  }

  /** AskQuestionCard's Submit — resumes via turn(pendingMessage, { pendingClarificationId, clarificationAnswer }), mirroring handleApprove's "resolved by ID" resume. */
  function handleAskSubmit(entryId: string, pendingMessage: string, pendingClarificationId: string, response: AskResponse): void {
    setEntries((prev) => resolveEntry(prev, entryId, 'clarification', { resolution: 'answered', answer: response }))
    void runTurn(pendingMessage, false, undefined, pendingClarificationId, response)
  }

  /** PlanApprovalCard's Approve — resumes via turn(pendingMessage, { planApprovalId, planDecision: 'approve' }), mirroring handleApprove's "resolved by ID" resume. */
  function handlePlanApprove(entryId: string, pendingMessage: string, planApprovalId: string): void {
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'approved' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'approve')
  }

  /** PlanApprovalCard's "Approve & don't re-prompt..." — P10's opt-in trust mode; same resume shape as handlePlanApprove, with 'approve_trusted' instead of 'approve'. */
  function handlePlanApproveTrusted(entryId: string, pendingMessage: string, planApprovalId: string): void {
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'approved_trusted' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'approve_trusted')
  }

  /** PlanApprovalCard's "Confirm edits & approve" — same resume shape as handlePlanApprove, plus the collected cancel/edit set. */
  function handlePlanApproveWithEdits(entryId: string, pendingMessage: string, planApprovalId: string, edits: PlanApprovalEdits): void {
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'approved_with_edits' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'approve_with_edits', edits)
  }

  /** PlanApprovalCard's Decline — discards the staged draft; see PlanApprovalService.resolvePendingPlanApproval's 'decline' branch. */
  function handlePlanDecline(entryId: string, pendingMessage: string, planApprovalId: string): void {
    setEntries((prev) => resolveEntry(prev, entryId, 'plan_approval', { resolution: 'declined' }))
    void runTurn(pendingMessage, false, undefined, undefined, undefined, planApprovalId, 'decline')
  }

  if (needsSetup) {
    return (
      <SetupWizard
        isDesktop={isTauri()}
        onComplete={handleSaveSettings}
        onSkip={() => setNeedsSetup(false)}
      />
    )
  }

  if (view === 'search') {
    return <SearchPanel search={handleSearchTranscript} onCancel={() => setView('chat')} />
  }

  if (view === 'goals') {
    return <GoalsPanel state={goalGraphState} onCancel={() => setView('chat')} />
  }

  if (view === 'write') {
    return <Suspense fallback={<p>Opening Write…</p>}><WriteHost config={config} onClose={() => setView('chat')} onSwitch={() => setView('email')} /></Suspense>
  }

  if (view === 'email') {
    return <Suspense fallback={<p>Opening Email…</p>}><EmailHost config={config} onClose={() => setView('chat')} onSwitch={(t) => setView(t)} /></Suspense>
  }

  if (view === 'memory') {
    return <MemoryPanel data={memoryPanelData} message={memoryPanelMessage} busy={memoryPanelBusy} onClose={() => setView('chat')} {...memoryPanelHandlers} />
  }

  if (view === 'settings') {
    return (
      <SettingsScreen
        config={config}
        overriddenKeys={overriddenKeys}
        layerPins={layerPins}
        isDesktop={isTauri()}
        apiKeyMigrationNotice={apiKeyMigrationNotice}
        busy={busy}
        onSave={handleSaveSettings}
        onCancel={() => setView('chat')}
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
        onExport={() => void handleExportTranscript()}
        canExport={entries.length > 0}
      />
    )
  }

  // The drop-down after "Aielia": on the desktop it opens Write or Email inside the app, on the hosted pages it goes to /write/ or /email/.
  const appSwitch = appSwitchHandler('chat', { desktop: (target) => setView(target === 'email' ? 'email' : 'write') })

  return (
    <div className="app">
      <header className="app__header">
        <span className="app__header-brand">
          <span className="app__header-title"><a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title="Go to myaielia.com">Aielia</a> {appSwitch ? <AppSwitcher current="chat" onSelect={appSwitch} disabled={busy} apps={availableApps('chat')} /> : 'Chat'}</span>
          <span className="app__header-badge" title="Early-stage alpha software — expect rough edges and breaking changes.">Alpha</span>
          {config.dangerouslySkipPermissions && (
            <button
              type="button"
              className="app__approvals-off"
              title={`Approval prompts are turned off: ${isTauri() ? 'writes run without asking (a system dialog still asks before a shell command)' : 'writes and commands run without asking'}. Open Settings to change this.`}
              onClick={() => void handleOpenSettings()}
            >
              Approvals off
            </button>
          )}
        </span>
        <div className="app__header-actions">
          <button type="button" aria-label="New chat" title="New chat" disabled={busy} onClick={() => void handleClearConversation()}>New chat</button>
          <button type="button" aria-label="Search" title="Search past messages" onClick={() => setView('search')}>Search</button>
          <div className="app__header-more" ref={headerMoreRef}>
            <button
              type="button"
              className="app__more-button"
              aria-label="More actions"
              title="More actions"
              aria-haspopup="true"
              aria-expanded={headerMenuOpen}
              onClick={() => setHeaderMenuOpen((open) => !open)}
            >
              ⋯
            </button>
            {/* Wide windows show these inline; below 640px CSS folds them into the "⋯" menu. The real buttons stay in the DOM either way. */}
            <div className={`app__header-secondary${headerMenuOpen ? ' app__header-secondary--open' : ''}`} onClick={() => setHeaderMenuOpen(false)}>
              <button type="button" aria-label="Undo last exchange" title="Undo last exchange" disabled={busy || entries.length === 0} onClick={() => void handleUndoLastTurn()}>Undo</button>
              {planGraphModeEnabled && (planGraphSource || activePlanStatus || planState) && (
                <button type="button" className="app__plan-graph-link" onClick={() => setPlanVizOpenPersisted(!planVizOpen)}>Plan graph</button>
              )}
            </div>
          </div>
          <button type="button" className="app__settings-button" aria-label="Settings" onClick={() => void handleOpenSettings()}>⚙</button>
        </div>
        <SiteNav />
      </header>
      {planGraphModeEnabled && planVizOpen && (
        <PlanVizPanel
          snapshot={planSnapshot}
          fullscreen={planVizFullscreen}
          onToggleFullscreen={() => setPlanVizFullscreenPersisted(!planVizFullscreen)}
          onClose={() => setPlanVizOpenPersisted(false)}
        />
      )}
      {keyMissing && <KeyNotice onAddKey={() => setNeedsSetup(true)} />}
      <div className="app__messages">
        {showDemo && entries.length === 0 && (
          <div className="app__demo">
            <div className="app__demo-note">{DEMO_NOTE}</div>
            <ChatMessageBubble role="user" content={DEMO_USER_MESSAGE} />
            <ApprovalCard
              pendingMessage={DEMO_USER_MESSAGE}
              reason={DEMO_APPROVAL_REASON}
              riskLevel="HIGH"
              illustrative
              onApprove={() => setShowDemo(false)}
              onDeny={() => setShowDemo(false)}
            />
          </div>
        )}
        {entries.map((entry, entryIndex) => {
          switch (entry.kind) {
            case 'user':
              return <ChatMessageBubble key={entry.id} role="user" content={entry.content} />
            case 'explain':
              return <ExplainBubble key={entry.id} command={entry.command} lines={entry.lines} />
            case 'assistant':
              return (
                <Fragment key={entry.id}>
                <ChatMessageBubble
                  role="assistant"
                  content={entry.content}
                  riskLevel={entry.riskLevel}
                  proposerKind={entry.proposerKind}
                />
                {entry.contradictionNotice && <p className="turn-notice" role="note">{entry.contradictionNotice}</p>}
                {entry.reviewNotice && <p className="turn-notice" role="note">{entry.reviewNotice}</p>}
                {entry.auditNotice && <p className="turn-notice" role="note">{entry.auditNotice}</p>}
                {entry.pausedNote && <p className="turn-notice" role="note">{entry.pausedNote}</p>}
                {/* R7: next-step options only under the newest reply, and only while nothing is in flight — picking one fills the composer as an editable draft, it never sends. */}
                {entryIndex === entries.length - 1 && !busy && entry.nextSteps && entry.nextSteps.length > 0 && (
                  <NextStepChips
                    steps={entry.nextSteps}
                    onPick={(description) => {
                      setInput(description)
                      composerRef.current?.focus()
                    }}
                  />
                )}
                </Fragment>
              )
            case 'stopped':
              return <div key={entry.id} className="app__stopped" role="status">Stopped</div>
            case 'error':
              return (
                <ChatMessageBubble
                  key={entry.id}
                  role="error"
                  content={entry.content}
                  onRetry={entry.retryable ? () => handleRetry(entry.retryMessage, entry.retryApproved, entry.retryPendingActionId) : undefined}
                />
              )
            case 'approval':
              return (
                <ApprovalCard
                  key={entry.id}
                  pendingMessage={entry.pendingMessage}
                  reason={entry.reason}
                  riskLevel={entry.riskLevel}
                  pendingActionKind={entry.pendingActionKind}
                  resolution={entry.resolution}
                  onApprove={() => handleApprove(entry.id, entry.pendingMessage, entry.pendingActionId)}
                  onDeny={() => handleDeny(entry.id, entry.pendingMessage, entry.reason, entry.pendingActionId)}
                />
              )
            case 'clarification':
              return (
                <AskQuestionCard
                  key={entry.id}
                  questions={entry.questions}
                  resolution={entry.resolution}
                  answer={entry.answer}
                  onSubmit={(response) => handleAskSubmit(entry.id, entry.pendingMessage, entry.pendingClarificationId, response)}
                />
              )
            case 'escalation':
              return (
                <EscalationBanner
                  key={entry.id}
                  reason={entry.reason}
                  onRetry={() => handleRetry(entry.pendingMessage, false)}
                />
              )
            case 'plan_approval':
              return (
                <PlanApprovalCard
                  key={entry.id}
                  planApproval={entry.planApproval}
                  resolution={entry.resolution}
                  onApprove={() => handlePlanApprove(entry.id, entry.pendingMessage, entry.planApprovalId)}
                  onApproveTrusted={() => handlePlanApproveTrusted(entry.id, entry.pendingMessage, entry.planApprovalId)}
                  onApproveWithEdits={(edits) => handlePlanApproveWithEdits(entry.id, entry.pendingMessage, entry.planApprovalId, edits)}
                  onDecline={() => handlePlanDecline(entry.id, entry.pendingMessage, entry.planApprovalId)}
                  onViewGraph={planGraphModeEnabled ? () => setPlanVizOpenPersisted(true) : undefined}
                />
              )
          }
        })}
        {busy && streamingText && <ChatMessageBubble role="assistant" content={streamingText} />}
        {busy && (!streamingText || progress) && (
          <div className="app__typing">
            {progress
              ? progress.planPosition
                // Phase 3.2: a plan-driven turn shows live position instead of the generic
                // step counter for the duration of the run — harness-internal node detail is
                // still available via /why once the turn finishes.
                ? `${progress.planPosition.templateName ?? 'custom plan'} — step ${progress.planPosition.stepIndex} of ${progress.planPosition.stepCount} (${progress.planPosition.completionPct.toFixed(0)}%)${progress.currentNode ? ` — ${nodeDisplayName(progress.currentNode)}…` : ''}`
                : `Step ${progress.stepsUsed} of ${progress.maxSteps}${progress.currentNode ? ` — ${nodeDisplayName(progress.currentNode)}…` : ''}`
              : 'thinking…'}
            {` · ${formatElapsed(elapsedSeconds)}`}
          </div>
        )}
        {busy && liveToolSteps.length > 0 && (
          <div className="app__tool-steps">
            {liveToolSteps.map((step, i) => (
              <div key={i} className="app__tool-step">⚙ {step.summary}</div>
            ))}
          </div>
        )}
        {queuedUserMessages.map((m) => (
          <ChatMessageBubble key={m.id} role="user" content={m.content} />
        ))}
        <div ref={bottomRef} />
      </div>
      {/* Phase 3.2: persistent, visible only while a durable plan is actually active — chat-ui
          had zero plan awareness before this (closes a total gap, not an enhancement). */}
      {activePlanStatus && (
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
              {planState.tasks.length === 1 ? '' : 's'} so far) — refine it below, or say &quot;cancel plan&quot; to stop.
            </>
          ) : (
            'Plan staged for approval — see the approval card above.'
          )}
        </div>
      )}
      {undoNotice && <div className="app__notice" role="status">{undoNotice}</div>}
      <form className="app__composer" onSubmit={handleSubmit}>
        <textarea
          ref={composerRef}
          value={input}
          onChange={handleComposerInput}
          onKeyDown={handleComposerKeyDown}
          placeholder={keyMissing ? 'Add your AI key to chat…' : planState?.mode === 'drafting' ? 'Refine the plan…' : 'Message Aielia…'}
          rows={1}
          disabled={!goalGraphModeEnabled && busy}
        />
        {busy && stoppable && (
          <button type="button" className="app__stop" aria-label="Stop" title="Stop this reply" onClick={() => turnAbortRef.current?.abort()}>Stop</button>
        )}
        {(!busy || !stoppable || goalGraphModeEnabled) && (
          <button type="submit" disabled={!keyMissing && ((!goalGraphModeEnabled && busy) || !input.trim())}>{keyMissing ? 'Add your key' : 'Send'}</button>
        )}
      </form>
      <div className="app__composer-disclaimer">
        {AI_DISCLOSURE}{' '}
        <a href={TERMS_URL} target="_blank" rel="noreferrer">Terms</a> · <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy</a>
      </div>
    </div>
  )
}
