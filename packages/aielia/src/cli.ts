#!/usr/bin/env node
import { excludeAieliaStateFromGit } from './git-exclude.js'
import { createInterface } from 'node:readline'
import { writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { join, resolve as resolvePath } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ANTHROPIC_DEFAULT_MODEL,
  OPENAI_DEFAULT_MODEL,
  OPENROUTER_DEFAULT_MODEL,
  DEEPSEEK_DEFAULT_MODEL,
  FileSystemAdapter,
  FileSystemExperienceStore,
  runConfigCommand,
  runLayersCommand,
  runMemoryCommand,
  parseModelCommand,
  createSessionState,
  noteNoTrace,
  resetForNewSession,
  explainInputOf,
  explainBlock,
  planBlock,
  routePlanCommand,
  planSketchRequest,
  planSketchReply,
  createTurnDriver,
  createLineDispatcher,
  planGraphMissingText,
  planGraphUnavailableText,
  planGraphStaticView,
  narrowPlanNodes,
  runCheckpointCommand,
  runStatusCommand,
  exportPath,
  planTranscriptExport,
  planMemoryExport,
  exportFailedText,
  runUndoCommand,
  runUndoActionCommand,
  runCostCommand,
  runMemoryShow,
  runSearchCommand,
  runGoalsCommand,
  runDoctorCommand,
  type SessionState,
  type FileExportRequest,
  InMemoryReminderStore,
  type ILLMClient,
  type TokenUsage,
  type FsBackend,
} from '@buildaharness/runtime'
import type { AskResponse } from '@buildaharness/harness'
import { parseProjectCommand } from './project-command.js'
import { parseEmailCommand, formatEmailCommand } from './email/email-command.js'
import { OfflineEmailSession } from './email/offline-session.js'
import { parseUndoActionCommand } from './undo-action-command.js'
import { createLlmClient } from './llm-client-factory.js'
import type { GoalGraphState } from './goal-graph-service.js'
import { presentTurnResult, approvalLabels, NO_TRACE, DEFAULT_APPROVAL_REASON, DEFAULT_CLARIFICATION_REASON, MISSING_PLAN_APPROVAL_ID_REASON } from './turn-presentation.js'
import { canRememberApproval } from './turn-policy.js'
import { ApprovalMemory, scopeOfMessage } from './approval-memory.js'
import { buildAssistantOptions, CLI_FEATURES } from './assistant-options.js'
import { withCostEstimate as sharedWithCostEstimate } from './turn-cost.js'
import { planUndo } from './undo-plan.js'
import { PersonalAssistant, type AssistantProgress, type AssistantTrace, type AssistantSource, type AssistantTurnResult } from './assistant.js'
import { memoryAuditLogEnabled } from './memory-service.js'
import { activityLogEnabled, createActivityLogger } from './activity-log.js'
import type { AssistantToolStep } from './tool-step.js'
import { nodeDisplayName, nodeToLayer, LAYER_DISPLAY_NAME } from './node-display-names.js'
import { explainWhy, explainLayers, explainSources, explainSteps, explainPlan, type TurnExplainInput } from './run-explain.js'
import { classifyError } from './error-classifier.js'
import { createNodeFsBackend } from './node-fs-backend.js'
import { ClaudeCliLLMClient } from './claude-cli-llm-client.js'
import { runApprovedShellCommand } from './shell-executor.js'
import { createResendSender, type SendEmail } from './email.js'
import { createSmtpSender } from './email-smtp.js'
import { braveSearch } from '@buildaharness/runtime/web'
import { resolveConfig, validateConfig, ConfigValidationError, type AssistantConfig, type ConfigStore } from './config.js'
import {
  appPaths,
  jsonConfigStore,
  createLineQueue,
  createPrompter,
  formatCommandHelp,
  isQuitCommand,
  stripTerminalControls,
  StartupError,
  type SelectOption,
} from '@buildaharness/app-node'
import { CLI_COMMANDS } from './commands.js'
import { AIELIA_IDENTITY } from './config-identity.js'
import { applyLayerSettings, formatLayerListing, layerWarnings, sanitizeLayerChoices, withLayerChoice, LayerSettingError } from './layer-settings.js'
import { isConfigKey, findInvalidNumericSettings, envOverridesFromProcessEnv, parseConfigValue, ConfigValueParseError, formatConfigListing, ENV_VAR_FOR_CONFIG_KEY, CONFIG_KEYS } from './cli-config.js'
import { formatStatus, formatTranscriptMarkdown, defaultExportFilename, formatMemorySummary, formatMemoryExport, defaultMemoryExportFilename, formatSearchResults, formatGoalGraphState, formatNextSteps, formatCostSummary, formatDoctorReport, formatUndoLogListing, formatMemoryPendingOutcome, formatMemoryHistory, formatMemoryArchive, formatMemoryStatus } from './cli-session.js'
import { formatMemoryEvents } from './memory-events.js'
import { formatSpendCapStatus } from './spend-cap.js'
import { checkProxyHealth, checkClaudeCli, checkWorkspaceRoot, checkDataDirWritable, checkMemoryHealth } from './doctor-checks.js'
import { resolveNonInteractiveApprovalMode, type NonInteractiveApprovalMode } from './non-interactive-mode.js'
import { LiveSteeringChannel } from './live-steering-channel.js'
import { isGoalGraphEnabled } from './goal-graph-flag.js'
import { isPlanGraphEnabled } from './plan-graph-flag.js'
import { planToSnapshot } from './plan-viz/plan-snapshot.js'
import { renderPlan } from './plan-viz/plan-raster.js'
import type { VizNode } from './plan-viz/types.js'
import type { TaskStatus } from '@buildaharness/harness'
import {  } from './goal-graph-suggest-flag.js'
import type { NextStepSuggestion } from './next-step-proposer.js'
import { maybeRunFirstRunSetup } from './first-run.js'
import { maybeShowTermsNotice } from './terms-notice.js'
import { AI_DISCLOSURE } from './terms-text.js'
import { testApiKey, type KeyedBackend, type KeyTestResult } from './provider-setup.js'
import { DEFAULT_TUI_MODE, shouldLaunchTuiApp } from './tui-mode-flag.js'
import { ICONS, toolStepIcon, PLAN_LINE_PREFIX } from './cli-icons.js'
import { parseCliArgs, cliHelpText } from './cli-args.js'
import {
  runUpdateCommand,
  checkForUpdate,
  cleanupStaleUpdateFiles,
  isRunningAsSea,
  shouldRunPassiveUpdateCheck,
  updateAvailableNotice,
} from './self-update.js'
import { CLI_VERSION } from './version.js'

/** console.log for any text that can carry stored, model, tool or web content: terminal escape sequences and other control characters are removed (same filter as stripTerminalControls), plain text is unchanged. */
function printSafe(...args: unknown[]): void {
  console.log(...args.map((a) => (typeof a === 'string' ? stripTerminalControls(a) : a)))
}


const { dataDir: defaultDataDir, configFile: defaultConfigFile } = appPaths(AIELIA_IDENTITY)
const defaultConfigStore = jsonConfigStore<AssistantConfig>(defaultConfigFile)

// Must match the exact path a FileSystemAdapter({ baseDir: dataDir, namespace:
// 'reminders' }) uses for the key "reminders" — see file-tools-mcp-server.mjs's
// doc comment — so the claude-cli backend's MCP subprocess and this process's
// own reminderStore (below) read/write the same file instead of two disconnected
// reminder lists. FileSystemAdapter's path formula is `${baseDir}/${namespace}/${sanitize(key)}.json`,
// and "reminders" sanitizes to itself (no special characters).
const defaultRemindersFile = join(defaultDataDir, 'reminders', 'reminders.json')

// Env vars still win over persisted config — see cli-config.ts's envOverridesFromProcessEnv
// and config.ts's resolveConfig — so this stays a behavior-preserving migration for anyone
// who already sets ASSISTANT_ENABLE_WEB etc. and never touches /config.
const defaultEnvOverrides = envOverridesFromProcessEnv(process.env)

const defaultNonInteractiveApprovalMode = resolveNonInteractiveApprovalMode(process.env)

// create() only supplies a default for storage the caller didn't already pass in (and falls
// back to in-memory outside a browser) — passing this explicit, filesystem-backed store is
// what gives the CLI real persistence across runs. See the internal plan Phase 3.
const defaultBackend = createNodeFsBackend()

/**
 * Builds the SendEmail transport for an approved `send_email` action, or undefined when email
 * isn't fully configured (validateConfig already rejects `enableEmail` without a usable transport,
 * so in practice this only returns undefined when `enableEmail` is off). The model never reaches
 * this — it only ever proposes; delivery happens here after approval.
 */
function buildEmailSender(config: AssistantConfig): SendEmail | undefined {
  if (!config.enableEmail || !config.emailFrom) return undefined
  if (config.emailProvider === 'smtp' && config.smtpHost && config.smtpPort) {
    return createSmtpSender({
      host: config.smtpHost,
      port: config.smtpPort,
      auth: config.smtpUser && config.smtpPass ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
      from: config.emailFrom,
    })
  }
  if (config.emailProvider === 'resend' && config.resendApiKey) {
    return createResendSender({ apiKey: config.resendApiKey, from: config.emailFrom })
  }
  return undefined
}

/**
 * Picks the ILLMClient for config.llmBackend. The switch over the five backends is the shared
 * createLlmClient (llm-client-factory.ts); only claude-cli is supplied here, because on this
 * surface it is a real node:child_process subprocess (ClaudeCliLLMClient), not the Tauri-bridged
 * client chat-ui's desktop build supplies, and it is always available (a plain browser tab, which
 * cannot spawn `claude`, returns undefined and gets the proxy fallback).
 */
function buildLlmClient(config: AssistantConfig, workspaceRoot: string, remindersFile: string): ILLMClient {
  return createLlmClient(config, {
    claudeCli: () =>
      new ClaudeCliLLMClient({
        fileTools: { workspaceRoot },
        remindersFile,
        shellTools: config.enableShell ? { workspaceRoot } : undefined,
        webTools: config.enableWeb ? { braveApiKey: config.braveApiKey as string | undefined } : undefined,
        actionTools: config.enableEmail ? { workspaceRoot } : undefined,
      }),
  })
}

/**
 * Builds a fresh PersonalAssistant (and the llmClient/search function it depends on) from a
 * resolved AssistantConfig — called once at startup and again after any /config change that
 * takes effect, so nothing requires a process restart. Reuses the same dataDir-backed stores
 * each time, so transcripts/experience/checkpoints/reminders carry over across a rebuild.
 */
interface BuildAssistantDeps {
  backend: FsBackend
  dataDir: string
  remindersFile: string
}

async function buildAssistant(config: AssistantConfig, { backend, dataDir, remindersFile }: BuildAssistantDeps): Promise<PersonalAssistant> {
  const workspaceRoot = config.workspaceRoot ?? process.cwd()
  // Aielia's state dirs must not show up in the user's `git status` or end up in their commits. Only for the real disk
  // backend: an injected one (tests) does not write into the working tree, and must not edit a real repo's git config.
  if (backend === defaultBackend) await excludeAieliaStateFromGit(workspaceRoot)
  const search = (query: string) => braveSearch(query, config.braveApiKey as string)

  // `search` above is the proxy backend's injected web_search implementation (its manual
  // tool loop calls it directly). The claude-cli backend can't take an injected function —
  // its tools run inside the `claude -p` subprocess — so buildLlmClient passes the same
  // Brave key through to the file-tools MCP server as env instead. Either way, `enableWeb`
  // now wires web_search on both backends.
  const llmClient = buildLlmClient(config, workspaceRoot, remindersFile)

  return PersonalAssistant.create(
    buildAssistantOptions(config, {
      llmClient,
      workspaceRoot,
      features: CLI_FEATURES,
      memory: new FileSystemAdapter({ backend, baseDir: dataDir, namespace: 'transcripts' }),
      experienceStore: await FileSystemExperienceStore.create({ backend, baseDir: dataDir, namespace: 'experience' }),
      checkpointStore: new FileSystemAdapter({ backend, baseDir: dataDir, namespace: 'checkpoints' }),
      reminderStore: new InMemoryReminderStore(new FileSystemAdapter({ backend, baseDir: dataDir, namespace: 'reminders' })),
      fileTools: { backend, workspaceRoot },
      webTools: config.enableWeb ? { search } : undefined,
      // executeCommand is the real child_process.spawn-based implementation (shell-executor.ts) —
      // wired in here, not inside assistant.ts, so the browser build never needs node:child_process.
      shellTools: config.enableShell
        ? { backend, workspaceRoot, timeoutMs: config.shellTimeoutMs, networkAllowlist: config.shellNetworkAllowlist, executeCommand: runApprovedShellCommand }
        : undefined,
      // The Resend/SMTP transport is wired in here, not inside assistant.ts, so the browser build
      // never needs nodemailer or a mail server — same split as shellTools' executeCommand.
      actionTools: (() => {
        const sendEmail = buildEmailSender(config)
        return sendEmail ? { backend, workspaceRoot, sendEmail } : undefined
      })(),
      // Opt-in durable record of tool calls/results and approvals (see activity-log.ts).
      onDebugLog: activityLogEnabled(process.env) ? createActivityLogger(join(dataDir, 'activity-log.jsonl')) : undefined,
    }),
  )
}

/** One choice of the approval selector: `key` is typed (or its number) and is what `askSelect` resolves with; the safe choice goes last. */
export type { SelectOption }

/** What the last turn left behind, with this app's trace, source, plan and usage types. */
type CliSession = SessionState<AssistantTrace, AssistantSource[], AssistantTurnResult['answerClaim'], AssistantTurnResult['planStatus'], AssistantTurnResult['planApproval'], TokenUsage, AssistantToolStep>

export interface RunCliOptions {
  /**
   * The Ink shell's seam for `/plan graph` (planGraphMode enabled): called with the drawable nodes to open the
   * full-screen pane. Without it (plain REPL, piped input) `/plan graph` prints one static render instead.
   */
  openPlanGraph?: (nodes: VizNode[]) => void
  /** Live per-task statuses from a running turn, forwarded for the open plan graph pane. */
  onPlanProgress?: (tasks: { id: string; status: TaskStatus }[]) => void
  /**
   * Called with true when a conversational turn starts being worked on and false when it has finished (in a
   * `finally`, so also after an error) — including turns run as deferred follow-ups, which no `dispatchLine()`
   * promise covers. The TUI's liveness indicator follows this rather than guessing from output events.
   */
  onTurnBusyChange?: (busy: boolean) => void
  dataDir?: string
  configStore?: ConfigStore
  backend?: FsBackend
  remindersFile?: string
  envOverrides?: Partial<AssistantConfig>
  nonInteractiveApprovalMode?: NonInteractiveApprovalMode
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  /**
   * Bypasses buildAssistant()'s config-driven backend selection entirely — the seam tests use
   * to hand runCli a PersonalAssistant wired to a scripted ILLMClient (same pattern as
   * assistant.test.ts) for deterministic command-dispatch/approval-flow coverage. When set, a
   * /config change that would otherwise rebuild the assistant leaves this instance in place.
   */
  assistant?: PersonalAssistant
  /** Overrides the rl.question-based approval prompt — lets tests script approve/decline answers without faking stdin/a real TTY. */
  askYesNo?: (question: string) => Promise<boolean>
  /** Overrides the rl.question-based free-text prompt the clarification sub-loop uses for option numbers, edit notes, and "Other" free text — lets tests script a multi-step answer without faking stdin/a real TTY. */
  askLine?: (question: string) => Promise<string>
  /** Overrides the rl.question-based structured multi-option prompt (Phase 7's approval selector) — lets tests script a selection by key without faking stdin/a real TTY. Resolves with the chosen `SelectOption.key`. */
  askSelect?: (question: string, options: SelectOption[]) => Promise<string>
  /** Test seam: skip the interactive first-run setup regardless of TTY state (also implied when `assistant` is passed). */
  skipFirstRunSetup?: boolean
  /** Test seam: where the terms acknowledgement is stored (defaults to the data dir). */
  termsDataDir?: string
  /** Test seam: script the first-run setup's line reads. */
  firstRunAsk?: (question: string) => Promise<string>
  /** Test seam: stub the live API-key check in the first-run setup (defaults to a real call to the provider). */
  firstRunTestKey?: (backend: KeyedBackend, key: string) => Promise<KeyTestResult>
}

export interface CliInstance {
  /** Parses and dispatches one line of input exactly as the REPL's 'line' handler does (same one-at-a-time queue) — the seam cli.test.ts drives command dispatch through without a live TTY. */
  dispatchLine(line: string): Promise<void>
  /** Keys of the slash-command dispatch table; the parity test compares them with COMMAND_REGISTRY. */
  commandNames: string[]
  close(): void
  /**
   * Additive, read-only accessor for the pinned-input TUI shell's status line
   * (the internal plan Phase 3) — the same two signals
   * printStatus() already renders as part of `/status` (lastPlanStatus !== undefined,
   * spendCapStatusLine()), just exposed here instead of only printed. Returns short indicator
   * strings in priority order; empty when there's nothing to report. Not used by the ordinary
   * readline REPL or by non-interactive/piped mode — only the TUI shell polls this.
   */
  getStatusIndicators(): Promise<string[]>
  /** Read-only: the plan graph's drawable nodes (with `live` statuses overlaid), or undefined when planGraphMode is disabled or there is no plan. Feeds the TUI's open plan graph pane. */
  getPlanGraphNodes(live?: { id: string; status: TaskStatus }[]): Promise<VizNode[] | undefined>
}

/**
 * The CLI's REPL, parameterized so cli.test.ts can import and drive it directly instead of only
 * through a live process (see non-interactive-mode.ts's doc comment for why that mattered before
 * this export existed — this is T1's answer to it). `main()` below calls this with no options,
 * getting exactly today's behavior; every option here has a real-filesystem/real-stdio default.
 */
export async function runCli(options: RunCliOptions = {}): Promise<CliInstance> {
  const dataDir = options.dataDir ?? defaultDataDir
  const configStore = options.configStore ?? defaultConfigStore
  const backend = options.backend ?? defaultBackend
  const remindersFile = options.remindersFile ?? defaultRemindersFile
  const envOverrides = options.envOverrides ?? defaultEnvOverrides
  const nonInteractiveApprovalMode = options.nonInteractiveApprovalMode ?? defaultNonInteractiveApprovalMode

  const inputStream = options.input ?? process.stdin
  const outputStream = options.output ?? process.stdout

  let persisted = await configStore.load()
  let { config, overriddenKeys } = resolveConfig(persisted, envOverrides)
  // The layers' AUDIT_* flags are the single source each layer reads, so the saved /layers choices are written onto process.env
  // (a flag the operator already set stays and is reported pinned). Re-run after every config change.
  let layerPins = applyLayerSettings(sanitizeLayerChoices(config.layers), process.env).pinned

  // First run with nothing configured: offer a one-line setup rather than
  // silently starting on the proxy backend against a proxy that isn't running.
  if (!options.skipFirstRunSetup && !options.assistant) {
    const isInteractive = (inputStream as NodeJS.ReadStream).isTTY === true
    let setupRl: ReturnType<typeof createInterface> | undefined
    const firstRunAsk =
      options.firstRunAsk ??
      ((question: string) => {
        setupRl ??= createInterface({ input: inputStream, output: outputStream })
        return new Promise<string>((resolvePrompt) => {
          setupRl!.question(question, (answer) => resolvePrompt(answer.trim()))
        })
      })
    try {
      await maybeShowTermsNotice({
        isInteractive,
        ask: firstRunAsk,
        log: (line) => outputStream.write(`${line}\n`),
        dataDir: options.termsDataDir,
      })
      persisted = await maybeRunFirstRunSetup({
        configStore,
        persisted,
        overriddenKeys,
        isInteractive,
        ask: firstRunAsk,
        log: (line) => outputStream.write(`${line}\n`),
        testKey: options.firstRunTestKey ?? ((backend, key) => testApiKey(backend, key)),
      })
    } finally {
      setupRl?.close()
    }
    ;({ config, overriddenKeys } = resolveConfig(persisted, envOverrides))
    layerPins = applyLayerSettings(sanitizeLayerChoices(config.layers), process.env).pinned
  }

  try {
    validateConfig({}, config)
    const numericProblems = findInvalidNumericSettings(config)
    if (numericProblems.length > 0) throw new ConfigValidationError(numericProblems.join(' '))
  } catch (err) {
    if (!(err instanceof ConfigValidationError)) throw err
    // Thrown, not printed + process.exit()ed here: under the Ink TUI console/stderr are captured into the (never rendered)
    // event log at this point, so a message printed here was lost and the process vanished without a word. main() prints
    // it on the real stderr, after the capture is restored, and sets a non-zero exit code.
    throw new StartupError(
      `Aielia cannot start with this configuration: ${err.message}\n` +
        `Fix it by setting the missing value (in the config file under ${dataDir}, or via the matching ASSISTANT_* environment variable), ` +
        'or by turning that feature off, then start again.',
    )
  }

  // Checked before anything else starts, not lazily at the first approval prompt — a session
  // that ran tool calls for several turns before hitting a HIGH-risk gate would otherwise fail
  // deep in, with no chance to recover the work already done, instead of failing immediately
  // with a clear explanation of what to do about it.
  if (nonInteractiveApprovalMode === 'require-tty' && !process.stdin.isTTY) {
    throw new StartupError(
      'ASSISTANT_NON_INTERACTIVE_APPROVAL=require-tty is set, but stdin is not a real TTY ' +
        '(piped/scripted input). Refusing to start rather than fail confusingly at the first ' +
        'approval prompt — see README.md\'s "Non-interactive / scripted use" section for the ' +
        'alternative (ASSISTANT_NON_INTERACTIVE_APPROVAL=decline).',
    )
  }

  let assistant = options.assistant ?? (await buildAssistant(config, { dataDir, backend, remindersFile }))

  const rl = createInterface({ input: options.input ?? process.stdin, output: options.output ?? process.stdout, prompt: 'you> ' })
  // Paused immediately, synchronously, before any awaits below get a chance to yield the event
  // loop: createInterface() switches its input stream to flowing mode as soon as it attaches its
  // own internal 'data' listener, so once we hit e.g. the listUndoLogEntries() await further
  // down, a piped/heredoc input whose lines are already fully buffered by the OS gets parsed into
  // 'line' events right then — and since EventEmitter#emit never queues an event for a listener
  // that isn't there yet, every line parsed before rl.on('line', ...) near the bottom of this
  // function runs is silently dropped, not just delayed. rl.prompt() below auto-resumes if
  // paused, but that resume is itself deferred (stream.resume() only schedules a nextTick flow
  // start) and everything from here to the rl.on('line', ...)/rl.resume() pair at the bottom
  // runs synchronously with no further awaits, so the listener is always in place first.
  rl.pause()

  // With no 'SIGINT' listener, readline's own Ctrl+C handling just pauses the interface
  // instead of exiting (see readline's 'SIGINT' event docs) — silently contradicting the
  // startup banner's "Ctrl+C to exit". Registering this listener makes Ctrl+C actually exit.
  rl.on('SIGINT', () => {
    printSafe('\nExiting.')
    process.exit(0)
  })

  // Display-only defaults, mirroring each backend's own fallback so the banner shows the
  // model that will actually be used even when config.model is unset — not authoritative
  // (each llmClient picks its own default independently), but sourced from the same
  // @buildaharness/runtime constants those clients use so the banner can't drift from them.
  const backendDisplayModel: Record<AssistantConfig['llmBackend'], string> = {
    proxy: ANTHROPIC_DEFAULT_MODEL,
    'claude-cli': '(your Claude Code default)',
    anthropic: ANTHROPIC_DEFAULT_MODEL,
    openai: OPENAI_DEFAULT_MODEL,
    openrouter: OPENROUTER_DEFAULT_MODEL,
    deepseek: DEEPSEEK_DEFAULT_MODEL,
  }
  const backendLine = `${config.llmBackend} · ${config.model ?? backendDisplayModel[config.llmBackend]}`

  // No silent default: capabilities only appear in the banner when actually configured,
  // so the banner never implies something is available that isn't.
  const enabledCapabilities: string[] = []
  if (config.enableWeb) enabledCapabilities.push('web search/fetch (brave)')
  if (config.enableShell) enabledCapabilities.push(`shell commands (${config.dangerouslySkipPermissions ? 'NOT approval-gated' : 'approval-gated'})`)
  const capabilityRow = enabledCapabilities.length > 0 ? `\n  tools     ${enabledCapabilities.join(', ')}` : ''
  // Loud and separate from the capability list above (which is easy to skim past) —
  // this changes the trust model for every HIGH-risk action, not just shell.
  const dangerBanner = config.dangerouslySkipPermissions
    ? '\n  ⚠ dangerouslySkipPermissions is ON — every approval prompt is skipped automatically.'
    : ''
  // Same "never silently in effect" reasoning as dangerBanner above — the opposite trust
  // direction (declines instead of skips), but just as important to surface up front.
  const nonInteractiveBanner =
    nonInteractiveApprovalMode === 'decline'
      ? '\n  ⚠ ASSISTANT_NON_INTERACTIVE_APPROVAL=decline — every approval prompt auto-declines.'
      : ''

  // The undo-log persists across sessions (it's on disk under the workspace, not in-memory) —
  // surfaced here so a user doesn't discover leftover revertible actions from a prior session
  // only by happening to run /undo-action or /status (T6).
  const startupUndoLogEntries = await assistant.listUndoLogEntries()
  const undoableFromBefore = startupUndoLogEntries.filter((e) => e.undoable).length
  const undoBanner =
    undoableFromBefore > 0
      ? `\n  undo      ${undoableFromBefore} earlier action${undoableFromBefore === 1 ? '' : 's'} can be reverted with /undo-action`
      : ''

  // The ledger is lifetime-cumulative (persisted across runs), so the status line's "this session" figures are the delta from here.
  const startupSpend = await assistant.getSpendState('cli')
  const fmtUsage = (input: number, output: number, cost: number): string => `↑${input.toLocaleString()} ↓${output.toLocaleString()} tokens (~$${cost.toFixed(4)})`
  const totalUsageRow = `\n  total     ${fmtUsage(startupSpend.cumulativeInputTokens, startupSpend.cumulativeOutputTokens, startupSpend.cumulativeCostUsd)} across all sessions`
  printSafe(
    [
      `Aielia v${CLI_VERSION}`,
      'Your personal assistant, one turn at a time.',
      ' ',
      `  backend   ${backendLine}${capabilityRow}${undoBanner}${totalUsageRow}${dangerBanner}${nonInteractiveBanner}`,
      ' ',
      '  /help commands   /config settings   Ctrl+C exit',
      `  ${AI_DISCLOSURE} (Alpha software.)`,
      ' ',
    ].join('\n'),
  )
  // M5: session start consolidates what earlier sessions left. Background, fail-open, a no-op unless AUDIT_MEMORY_CONSOLIDATION is on.
  void assistant.proposeMemoryConsolidation('cli').catch(() => undefined)
  rl.prompt()

  // What the last turn left behind (trace, sources, plan status, a plan awaiting approval, usage, tool steps, why there is no trace):
  // the session-state port of the shared session handlers (runtime `parts/session-handlers`). The commands below read and reset it through them.
  const session: CliSession = createSessionState()

  // Phase 7's "don't ask again" option: this process only (never written to `configStore`), reset by `/clear`. What it
  // covers is the specific folder, command, recipient set or message that was approved (approval-memory.ts), not a
  // whole kind of action or risk level.
  const approvalMemory = new ApprovalMemory()

  /** The three choices every approval prompt offers (Phase 7) — "No" last, so `askSelect`'s fail-closed fallback (no real answer read) always resolves to declining, never approving. */
  const APPROVAL_OPTIONS: SelectOption[] = [
    { key: 'y', label: 'Yes' },
    { key: 'a', label: "Yes, don't ask again this session" },
    { key: 'n', label: 'No' },
  ]

  function priceUsage(usage: TokenUsage): TokenUsage {
    return sharedWithCostEstimate(usage, { backend: config.llmBackend, model: config.model })
  }

  /** What the last turn left behind, in the shape the shared explainers (run-explain.ts) take, so /why, /layers, /sources, /steps and /plan read identically on both surfaces. */
  function lastTurnExplainInput(): TurnExplainInput {
    return explainInputOf(session, assistant.getLastMemoryInjection())
  }

  /** The plan as one block led by PLAN_LINE_PREFIX when one is drafted (the TUI draws it as a bordered box), else the explainer's own words. */
  function printPlan(goalGraph?: GoalGraphState): void {
    printSafe(planBlock(session, (g) => explainPlan({ ...lastTurnExplainInput(), goalGraph: g as GoalGraphState | undefined }), PLAN_LINE_PREFIX, goalGraph))
  }

  /** `/plan sketch <request>`: one bounded, advisory call that prints a proposed task list; nothing is staged. The reply is marked as an assistant reply so the TUI renders its markdown. */
  async function handlePlanSketch(args: string[]): Promise<void> {
    const request = planSketchRequest(args)
    if (request.kind === 'usage') {
      printSafe(request.text)
      return
    }
    printSafe(request.intro)
    const result = await assistant.sketchPlan('cli', request.request)
    printSafe(planSketchReply(result.reply))
    if (result.usage) session.lastTurnUsage = priceUsage(result.usage)
  }

  /**
   * The choices a staged whole-plan approval offers — the CLI counterpart to chat-ui's `PlanApprovalCard` buttons, resolved through the exact same
   * `PlanApprovalService`. `'d'` ("decide later") is CLI-specific: a plan is a document worth reading before signing off, so returning control to the
   * REPL beats forcing an answer under the prompt. `'n'` (Decline) stays last so `askSelect`'s fail-closed fallback can only ever decline.
   */
  const PLAN_APPROVAL_OPTIONS: SelectOption[] = [
    { key: 'y', label: 'Approve' },
    { key: 'e', label: 'Approve with edits' },
    { key: 't', label: 'Approve & trust this plan (its write/shell steps stop re-prompting)' },
    { key: 'd', label: 'Decide later — /plan approve|edit|decline' },
    { key: 'n', label: 'Decline' },
  ]

  /** The plan graph's nodes (live statuses overlaid), optionally narrowed to one goal thread; undefined when there is nothing to draw. */
  async function loadPlanGraphNodes(live?: { id: string; status: TaskStatus }[], threadId?: string): Promise<VizNode[] | undefined> {
    const record = await assistant.getPlanGraph('cli')
    if (!record) return undefined
    return narrowPlanNodes(planToSnapshot(record, live ?? []).nodes, threadId)
  }

  /** `/plan graph [thread-id]` — read-only plan graph. TUI: opens the pane. Plain CLI: one static render at the terminal width (checklist when it cannot be drawn). */
  async function handlePlanGraph(args: string[]): Promise<void> {
    const nodes = await loadPlanGraphNodes(undefined, args[0])
    if (!nodes) {
      printSafe(planGraphMissingText(args[0]))
      return
    }
    if (options.openPlanGraph) {
      const probe = renderPlan(nodes, { maxCols: 80 })
      if (probe.ok) {
        options.openPlanGraph(nodes)
        return
      }
      printSafe(planGraphUnavailableText(probe.message))
      printPlan()
      return
    }
    const cols = process.stdout.columns || 80
    const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR
    const view = planGraphStaticView(nodes, renderPlan(nodes, { maxCols: cols, color }), cols)
    for (const block of view.blocks) printSafe(block)
    if (view.checklist) printPlan()
  }

  async function handlePlan(args: string[]): Promise<void> {
    const route = routePlanCommand(args, isPlanGraphEnabled(config.planGraphMode))
    switch (route.kind) {
      case 'graph': return handlePlanGraph(route.args)
      case 'sketch': return handlePlanSketch(route.args)
      case 'approval': return driver.handlePlanApprovalCommand(route.sub)
      case 'show': {
        // A plan staged for approval is what "/plan" shows while it is pending (the "Decide later" option points here).
        if (session.pendingPlanApproval?.snapshot) {
          driver.printPlanApproval(session.pendingPlanApproval.snapshot)
          return
        }
        // No drafted plan, but the request may still have been worked as tracked goal tasks (explainPlan words that).
        printPlan(session.lastPlanStatus ? undefined : await assistant.getGoalGraphState('cli'))
      }
    }
  }

  function printWhy(): void {
    printSafe(explainBlock(explainWhy(lastTurnExplainInput())))
  }

  function printLayers(): void {
    printSafe(explainBlock(explainLayers(lastTurnExplainInput())))
  }

  function printSources(): void {
    printSafe(explainBlock(explainSources(lastTurnExplainInput())))
  }

  function printSteps(): void {
    printSafe(explainBlock(explainSteps(lastTurnExplainInput())))
  }

  function printHelp(): void {
    printSafe(`\n${formatCommandHelp(CLI_COMMANDS)}\n`)
  }

  /** Ends the current conversation: clears transcript/facts/plan state and resets the display state so /why, /sources, /plan reflect the fresh session. */
  async function handleClear(): Promise<void> {
    await assistant.clearSession('cli')
    resetForNewSession(session)
    approvalMemory.clear()
    printSafe('\n✓ Started a fresh conversation.\n')
  }

  /** `/checkpoint` inspects a stuck harness checkpoint; `/checkpoint clear` discards it (a scoped alternative to `/clear`). The words are the shared `runCheckpointCommand`'s. */
  async function handleCheckpoint(args: string[]): Promise<void> {
    printSafe(await runCheckpointCommand(args, { clear: () => assistant.clearCheckpoint('cli'), status: () => assistant.getCheckpointStatus('cli') }))
  }

  async function printStatus(): Promise<void> {
    printSafe(
      await runStatusCommand(session, {
        transcriptLength: async () => (await assistant.getTranscript('cli')).length,
        undoLogEntries: () => assistant.listUndoLogEntries(),
        spendCapLine: spendCapStatusLine,
        format: (info) => formatStatus({ config, overriddenKeys, ...info }),
      }),
    )
  }


  /** Shared by /status and /cost (plan T2 step 5: "not a separate display") — undefined when no ceiling is configured. */
  async function spendCapStatusLine(): Promise<string | undefined> {
    if (config.sessionCostLimitUsd === undefined && config.sessionCallLimit === undefined) return undefined
    const state = await assistant.getSpendState('cli')
    return formatSpendCapStatus(state, { sessionCostLimitUsd: config.sessionCostLimitUsd, sessionCallLimit: config.sessionCallLimit })
  }

  /** Carries out an export the shared handlers planned: the file write is the CLI's; a failed write is reported, not thrown. */
  async function carryOutExport(plan: { kind: 'nothing'; text: string } | FileExportRequest): Promise<void> {
    if (plan.kind === 'nothing') {
      printSafe(plan.text)
      return
    }
    try {
      await writeFile(plan.path, plan.content(), 'utf-8')
      printSafe(plan.doneText)
    } catch (err) {
      printSafe(exportFailedText(classifyError(err).message))
    }
  }

  /** Writes the session transcript to a markdown file — an explicit argument overrides the default filename, resolved relative to process.cwd() if not absolute. */
  async function handleExport(args: string[]): Promise<void> {
    const transcript = await assistant.getTranscript('cli')
    await carryOutExport(planTranscriptExport(transcript.length, exportPath(args, process.cwd(), defaultExportFilename, resolvePath), () => formatTranscriptMarkdown(transcript)))
  }

  /**
   * Removes the last exchange from conversation history. Only affects what the model remembers — a real write_file/run_shell_command effect from the
   * undone turn is not reversed, and a created reminder stays active; the shared `runUndoCommand` words that caveat.
   */
  async function handleUndo(): Promise<void> {
    printSafe(await runUndoCommand(session, { transcript: () => assistant.getTranscript('cli'), plan: planUndo, undoLast: () => assistant.undoLastTurn('cli') }))
  }

  /**
   * `/undo-action` with no argument lists real filesystem effects still on record as revertible. `/undo-action <id>` stages a revert of that entry as its
   * own approval-gated action: staging happens synchronously here, so the confirmation prompt is driven directly rather than via handleTurn's needs_approval branch.
   */
  async function handleUndoAction(args: string[]): Promise<void> {
    const outcome = await runUndoActionCommand(args, {
      parse: parseUndoActionCommand,
      list: () => assistant.listUndoLogEntries(),
      formatListing: formatUndoLogListing,
      stage: (id) => assistant.stageUndoAction(id),
    })
    if (outcome.kind === 'text') {
      printSafe(outcome.text)
      return
    }
    printSafe(outcome.header)
    const confirmed = await askYesNo(outcome.question)
    noteNoTrace(session, NO_TRACE.stagedAction('revert', confirmed ? 'approved' : 'declined'))
    await driver.handleTurn('', confirmed, outcome.pendingActionId)
  }


  function memoryShowText(): Promise<string> {
    return runMemoryShow({
      summary: () => assistant.getMemorySummary('cli'),
      digestCount: async () => (await assistant.listSessionDigests()).length,
      status: () => assistant.getMemoryStatus('cli'),
      formatStatus: formatMemoryStatus,
      formatSummary: formatMemorySummary,
    })
  }

  /**
   * `/memory export [file]` — writes the full, unbounded learned-experience contents (every
   * strategy weight/decomposition/recovery sequence, not just the 20-entry preview `/memory`
   * prints) plus facts/reminders to a JSON file. Mirrors handleExport's shape: explicit
   * argument overrides the default filename, resolved relative to process.cwd() if not
   * absolute, a failed write is reported rather than thrown. Read-only over already-persisted
   * data — never an LLM call or network request.
   */
  async function handleMemoryExport(args: string[]): Promise<void> {
    const data = await assistant.exportMemory('cli')
    await carryOutExport(planMemoryExport(exportPath(args, process.cwd(), defaultMemoryExportFilename, resolvePath), () => formatMemoryExport(data)))
  }

  /** `/memory ...`: routed and worded by the shared `runMemoryCommand`; this runs the requests against the assistant and prints the text. */
  async function handleMemory(args: string[]): Promise<void> {
    const text = await runMemoryCommand(args, {
      exportMemory: handleMemoryExport,
      show: memoryShowText,
      confirmPendingFact: (selector) => assistant.confirmPendingFact(selector),
      rejectPendingFact: (selector) => assistant.rejectPendingFact(selector),
      forgetFact: (selector, erase) => assistant.forgetFact(selector, 'cli', erase),
      forgetDigests: (id) => assistant.forgetDigests(id),
      memoryEvents: (limit, filter) => assistant.memoryEvents(limit, filter),
      memoryHistory: () => assistant.memoryHistory(),
      memoryStatus: () => assistant.getMemoryStatus('cli'),
      forgetArchivedFact: (selector) => assistant.forgetArchivedFact(selector),
      restoreArchivedMemory: (selector) => assistant.restoreArchivedMemory(selector, 'cli'),
      listArchivedFacts: () => assistant.listArchivedFacts(),
      restorableArchiveCount: () => assistant.restorableArchiveCount(),
      setMemoryEnabled: (on) => assistant.setMemoryEnabled(on),
      undoMemoryChange: (selector) => assistant.undoMemoryChange(selector, 'cli'),
      acceptMemoryProposal: (selector) => assistant.acceptMemoryProposal(selector, 'cli'),
      dismissMemoryProposal: (selector) => assistant.dismissMemoryProposal(selector),
      // Runs whichever consolidator is registered (PersonalAssistant registers M5's), then the proposals are listed.
      consolidateMemory: () => assistant.consolidateMemory('cli'),
      memoryProposals: () => assistant.memoryProposals(),
      auditLogEnabled: memoryAuditLogEnabled,
      format: { pendingOutcome: formatMemoryPendingOutcome, events: formatMemoryEvents, history: formatMemoryHistory, status: formatMemoryStatus, archive: formatMemoryArchive },
    })
    if (text !== undefined) printSafe(text)
  }

  /** `/search <query>` — ranked search over past messages (see PersonalAssistant.searchTranscript), never an LLM call or network request. A query with no terms is treated the same as no results, not an error. */
  async function handleSearch(args: string[]): Promise<void> {
    printSafe(await runSearchCommand(args, { search: (query) => assistant.searchTranscript(query), format: formatSearchResults }))
  }

  /** `/goals` — R5's review surface: every known goal thread this session, tagged with its visibility bucket. A pure read; works whether or not goalGraphMode is enabled. */
  async function handleGoals(): Promise<void> {
    printSafe(await runGoalsCommand({ state: () => assistant.getGoalGraphState('cli'), format: formatGoalGraphState }))
  }

  async function printCost(): Promise<void> {
    printSafe(
      await runCostCommand(session, {
        spendCapLine: spendCapStatusLine,
        spendState: () => assistant.getSpendState('cli'),
        format: (info) => formatCostSummary({ ...info, backend: config.llmBackend }),
      }),
    )
  }

  async function handleDoctor(): Promise<void> {
    printSafe(
      await runDoctorCommand({
        checks: async () => {
          const workspaceRoot = config.workspaceRoot ?? process.cwd()
          return Promise.all([
            // Backend-specific checks only run for the backend actually in use — skipped, not reported as failing, for the one that is inactive.
            ...(config.llmBackend === 'proxy' ? [checkProxyHealth(config.proxyUrl)] : []),
            ...(config.llmBackend === 'claude-cli' ? [checkClaudeCli(process.env.CLAUDE_PATH ?? 'claude')] : []),
            checkWorkspaceRoot(workspaceRoot),
            checkDataDirWritable(backend, dataDir),
            ...checkMemoryHealth(await assistant.getMemoryStatus('cli')),
            // Informational only (always ok:true) — one command to confirm the active backend and flags.
            { label: `llmBackend: ${config.llmBackend}`, ok: true },
            { label: `enableShell: ${config.enableShell ?? false}, enableWeb: ${config.enableWeb ?? false}`, ok: true },
            // Provider API keys are stored plaintext in config.json, not an OS keychain.
            { label: 'provider keys stored: plaintext in config.json (no OS keychain integration)', ok: true },
          ])
        },
        format: formatDoctorReport,
      }),
    )
  }


  let lastProgressLineLength = 0
  function writeProgress(progress: AssistantProgress): void {
    // Layer name instead of the raw node id even on a non-plan turn (Phase 3.3: "Step 3/5 —
    // Verification…" reads better than "Step 3/5 — verify…") — falls back to the node's own
    // display name for loop-scaffolding nodes (context_compression etc.) that map to no layer.
    const layer = nodeToLayer(progress.currentNode)
    const label = layer ? LAYER_DISPLAY_NAME[layer] : nodeDisplayName(progress.currentNode)
    // A plan-driven turn gets a plan-aware prefix instead of the generic step counter for the
    // duration of the run (Phase 3.2) — the node/layer name is still shown after it, and full
    // harness-internal detail is still available via /why once the turn finishes.
    const prefix = progress.planPosition
      ? `[${progress.planPosition.templateName ?? 'custom plan'} — step ${progress.planPosition.stepIndex}/${progress.planPosition.stepCount} (${progress.planPosition.completionPct.toFixed(0)}%)]`
      : `[step ${progress.stepsUsed}/${progress.maxSteps}]`
    const line = stripTerminalControls(`${prefix}${label ? ` ${label}…` : ''}`)
    process.stdout.write(`\r${line.padEnd(lastProgressLineLength)}`)
    lastProgressLineLength = line.length
  }
  function clearProgress(): void {
    if (lastProgressLineLength === 0) return
    process.stdout.write(`\r${' '.repeat(lastProgressLineLength)}\r`)
    lastProgressLineLength = 0
  }

  // A discrete event, not a progress bar — each call gets its own scrolled-past line
  // (unlike writeProgress's single overwritten \r line), the way Claude Code's own CLI
  // shows a running log of what it's doing. Clears the progress line first so a tool step
  // never gets mangled mid-overwrite.
  function writeToolStep(step: AssistantToolStep): void {
    clearProgress()
    // A denied call reports twice — see AssistantToolStep.deniedReason's doc comment — so the
    // proposal line ("Reading X") a viewer already saw a moment earlier stays on screen and this
    // second line closes the loop instead of replacing it.
    if (step.deniedReason) {
      console.log(stripTerminalControls(`  ${ICONS.deniedStep} Denied: ${step.summary} — ${step.deniedReason}`))
    } else {
      console.log(stripTerminalControls(`  ${toolStepIcon(step.tool)} ${step.summary}`))
    }
    session.lastTurnToolSteps.push(step)
  }

  // The prompts are the shared fail-closed ones (@buildaharness/app-node): any failure to read a real answer is "no", never
  // "yes". A piped stdin is often read and closed before a slow turn reaches its approval prompt; that must decline, not
  // leave the action neither approved nor declined. Each `options.ask*` is a test/TUI seam that never touches stdin.
  const prompter = createPrompter({
    source: rl,
    say: printSafe,
    decline: nonInteractiveApprovalMode === 'decline',
    declineNotice: '[non-interactive mode: auto-declining — ASSISTANT_NON_INTERACTIVE_APPROVAL=decline]',
    isYes: (answer) => answer.toLowerCase().startsWith('y'),
    // A question still waiting when stdin closes is left unanswered, as this CLI always has: nothing is approved.
    pendingAtClose: 'leave',
  })

  function askYesNo(question: string): Promise<boolean> {
    return options.askYesNo ? options.askYesNo(question) : prompter.confirm(question)
  }

  /** Free text, for the clarification sub-loop and plan edits. A read failure is a blank (ignored) answer, and ends the sub-loop. */
  let inputUnavailable = false
  function askLine(question: string): Promise<string> {
    if (options.askLine) return options.askLine(question)
    return prompter.ask(question).then((answer) => {
      if (answer === undefined) inputUnavailable = true
      return answer ?? ''
    })
  }

  /** The approval selector. The Ink shell overrides it with `PromptBridge.askSelect`. Resolves with the chosen option's `key`. */
  function askSelect(question: string, selectOptions: SelectOption[]): Promise<string> {
    return options.askSelect ? options.askSelect(question, selectOptions) : prompter.select(question, selectOptions)
  }

  // Refreshes `config`/`overriddenKeys` from disk and rebuilds `assistant` so a persisted
  // change (set or reset) takes effect on the very next turn — no restart needed. Cheap
  // enough to call unconditionally rather than special-casing which keys "matter": it's
  // just re-running the same wiring buildAssistant/main already do once at startup.
  async function reloadAssistant(): Promise<void> {
    const nextPersisted = await configStore.load()
    ;({ config, overriddenKeys } = resolveConfig(nextPersisted, envOverrides))
    layerPins = applyLayerSettings(sanitizeLayerChoices(config.layers), process.env).pinned
    assistant = options.assistant ?? (await buildAssistant(config, { dataDir, backend, remindersFile }))
  }

  /** `/config`: decided by the shared `runConfigCommand`; this supplies the settings store and prints the blocks. */
  async function handleConfigCommand(args: string[]): Promise<void> {
    const blocks = await runConfigCommand(args, {
      keys: CONFIG_KEYS,
      isKey: isConfigKey,
      pinnedBy: (key) => (isConfigKey(key) && overriddenKeys.has(key) ? String(ENV_VAR_FOR_CONFIG_KEY[key]) : undefined),
      listing: () => formatConfigListing(config, overriddenKeys),
      parse: (key, raw) => parseConfigValue(key as (typeof CONFIG_KEYS)[number], raw),
      validateSet: (patch) => validateConfig(patch as Partial<AssistantConfig>, config),
      validateReset: async (key) => {
        // The reset must not leave a configuration that cannot start (e.g. dropping the apiKey of an API backend): the
        // next launch would refuse to run at all, and /config could no longer be used to repair it.
        const remaining: Partial<AssistantConfig> = { ...(await configStore.load()) }
        for (const k of key ? [key] : CONFIG_KEYS) delete remaining[k as keyof AssistantConfig]
        validateConfig({}, resolveConfig(remaining, envOverrides).config)
      },
      save: (patch) => configStore.save(patch as Partial<AssistantConfig>),
      // Takes effect immediately and can silently break the active session (e.g. reverting llmBackend mid-conversation), so a reset asks first; /config set is a single explicit value the user just typed.
      confirm: askYesNo,
      reload: reloadAssistant,
      describeError: (err) => (err instanceof ConfigValueParseError || err instanceof ConfigValidationError ? err.message : undefined),
    })
    for (const block of blocks) printSafe(block)
  }

  /**
   * `/layers settings|on|off|reset` — list the reasoning layers and switch one on or off (bare `/layers` is printLayers' last-turn view). Persists `config.layers` through the same store as /config and
   * re-applies the flags immediately; approval staging is locked, a follower layer has no switch of its own, and an operator-set AUDIT_* flag is reported as pinned.
   */
  async function handleLayers(args: string[]): Promise<void> {
    const blocks = await runLayersCommand(args, {
      choices: () => sanitizeLayerChoices(config.layers),
      listing: (choices) => formatLayerListing(choices, layerPins, process.env),
      withChoice: withLayerChoice,
      save: (patch) => configStore.save(patch),
      reload: reloadAssistant,
      isPinned: (id) => layerPins.has(id),
      warnings: () => layerWarnings(sanitizeLayerChoices(config.layers), layerPins, process.env),
      describeError: (err) => (err instanceof LayerSettingError ? err.message : undefined),
    })
    for (const block of blocks) printSafe(block)
  }

  /** Thin convenience wrapper over /config set model — not a second mechanism. Bare /model shows the current value. */
  async function handleModel(args: string[]): Promise<void> {
    const command = parseModelCommand(args, config.model, "(using each backend's default)")
    if (command.kind === 'show') printSafe(`\n${command.message}\n`)
    else await handleConfigCommand(command.configArgs)
  }

  /**
   * Thin convenience wrapper over /config set|reset activeProject — same relationship handleModel
   * has to /config set model. Bare /project shows the resolved current value (an explicit override
   * if one is set, else the workspace root buildAssistant derived it from — see
   * PersonalAssistant.getActiveProject's doc comment for why this is never itself undefined once
   * the assistant is built). /project clear reverts to that workspace-derived default.
   */
  async function handleProject(args: string[]): Promise<void> {
    const command = parseProjectCommand(args, assistant.getActiveProject())
    if (command.kind === 'show') printSafe(`\n${command.message}\n`)
    else if (command.kind === 'clear') await handleConfigCommand(['reset', 'activeProject'])
    else await handleConfigCommand(['set', 'activeProject', command.project])
  }

  /** /email <subcommand>: parsing and wording are shared (email/email-command.ts); the CLI only prints. */
  let offlineEmail: OfflineEmailSession | undefined
  async function handleEmail(args: string[]): Promise<void> {
    // No mail account can be connected from the CLI yet, so every run uses the sample mailbox over the fake provider (nothing leaves the machine).
    const command = parseEmailCommand(args)
    if (command.kind !== 'run') return printSafe(`\n${formatEmailCommand(command, true).join('\n')}\n`)
    offlineEmail ??= new OfflineEmailSession()
    printSafe(`\n(sample mailbox)\n${(await offlineEmail.run(args)).join('\n')}\n`)
  }

  // Phase 3 of plans/hierarchical_goal_tree_and_steering_plan.html (R1, mid-task steering): a plain message that arrives while a turn runs
  // is queued here and taken into account afterwards (the dispatcher below; it runs when goalGraphMode is on).
  const steeringChannel = new LiveSteeringChannel()

  // The turn driver (runtime `parts/turn-driver`): the sequencing of one turn, the approval and clarification prompts and the recording of
  // a finished turn. This supplies the reading, the writing and this app's wording.
  const driver = createTurnDriver<AssistantTurnResult, AssistantProgress, AssistantToolStep, ReturnType<typeof scopeOfMessage>, NextStepSuggestion[]>(
    {
      session,
      wording: {
        noTrace: NO_TRACE,
        approvalLabels,
        approvalOptions: APPROVAL_OPTIONS,
        planApprovalOptions: PLAN_APPROVAL_OPTIONS,
        defaultApprovalReason: DEFAULT_APPROVAL_REASON,
        defaultClarificationReason: DEFAULT_CLARIFICATION_REASON,
        missingPlanApprovalIdReason: MISSING_PLAN_APPROVAL_ID_REASON,
      },
      say: printSafe,
      write: (text) => void process.stdout.write(text),
      sanitize: stripTerminalControls,
      askSelect,
      askLine,
      inputUnavailable: () => inputUnavailable,
      runTurn: (message, request) =>
        assistant.turn(message, {
          sessionId: 'cli',
          ...request,
          clarificationAnswer: request.clarificationAnswer as AskResponse | undefined,
          // Passed unconditionally: with goalGraphMode off nothing is ever enqueued into it, so it is always empty (INV-43).
          steeringChannel,
        }),
      showProgress: writeProgress,
      clearProgress,
      planProgress: (tasks) => options.onPlanProgress?.(tasks),
      showToolStep: writeToolStep,
      approvalMemory,
      actionScope: (id) => assistant.approvalScopeOfPendingAction(id),
      messageScope: (riskLevel, message) => {
        const rememberable = canRememberApproval(riskLevel as AssistantTurnResult['riskLevel'])
        return rememberable && riskLevel ? scopeOfMessage(riskLevel as NonNullable<AssistantTurnResult['riskLevel']>, message) : undefined
      },
      recordDeclinedRequest: (message, reason) => assistant.recordDeclinedRequest('cli', message, reason),
      present: presentTurnResult,
      price: priceUsage,
      formatNextSteps,
      errorText: (err) => {
        const { message: errorMessage, retryable } = classifyError(err, config.llmBackend)
        return `\n[error] ${errorMessage}${retryable ? ' Type the message again to retry.' : ''}\n`
      },
    },
    PLAN_LINE_PREFIX,
    nonInteractiveApprovalMode === 'decline',
  )

  // A lookup keyed by the message's first whitespace-separated token. Each handler receives the remaining tokens as `args`.
  // Built once per runCli; the handlers read `config`/`overriddenKeys`/`assistant` through the closure, which reloadAssistant() reassigns.
  const commands: Record<string, (args: string[]) => void | Promise<void>> = {
    '/why': () => printWhy(),
    // Bare /layers is the last-turn fired/skipped view; its subcommands (settings/on/off/reset) edit the on/off choices.
    '/layers': (args) => (args.length === 0 ? printLayers() : handleLayers(args)),
    '/sources': () => printSources(),
    '/steps': () => printSteps(),
    '/plan': (args) => handlePlan(args),
    '/help': () => printHelp(),
    '/clear': () => handleClear(),
    '/new': () => handleClear(),
    '/status': () => printStatus(),
    '/export': (args) => handleExport(args),
    '/undo': () => handleUndo(),
    '/undo-action': (args) => handleUndoAction(args),
    '/memory': (args) => handleMemory(args),
    '/search': (args) => handleSearch(args),
    '/goals': () => handleGoals(),
    '/model': (args) => handleModel(args),
    '/project': (args) => handleProject(args),
    '/email': (args) => handleEmail(args),
    '/cost': () => printCost(),
    '/doctor': () => handleDoctor(),
    '/config': (args) => handleConfigCommand(args),
    '/checkpoint': (args) => handleCheckpoint(args),
  }

  // readline's 'line' event does not wait for a previous line's async handler, so every dispatch is chained onto one queue: one command
  // fully resolves before the next begins (two concurrent /config calls would validate against the same stale `config`). An unexpected
  // throw must not poison the queue for lines dispatched after it.
  const dispatcher = createLineDispatcher({
    commands,
    isQuit: isQuitCommand,
    // M3: refreshes the conversation's handoff digest at the session edge (no-op unless AUDIT_EPISODIC_DIGEST is on; fail-open).
    endSession: () => assistant.endSession('cli'),
    say: printSafe,
    close: () => rl.close(),
    handleTurn: (message) => driver.handleTurn(message),
    driver,
    onTurnBusyChange: options.onTurnBusyChange,
    goalGraphEnabled: () => isGoalGraphEnabled(config.goalGraphMode),
    steering: steeringChannel,
    logQueuedMessage: (message) => assistant.logQueuedMessage('cli', message),
    enqueue: (message) => enqueue(message),
  })
  const { enqueue } = createLineQueue(dispatcher.dispatchOne, (err) => {
    console.error('[unexpected error]', err)
  })
  const routeMessage = dispatcher.routeMessage

  rl.on('line', (line) => {
    const message = line.trim()
    if (!message) { rl.prompt(); return }
    void routeMessage(message).finally(() => rl.prompt())
  })
  // Safe to resume now — the 'line' listener right above is in place, so anything already
  // buffered on stdin (see the rl.pause() call up top) gets parsed and delivered, not dropped.
  rl.resume()

  return {
    commandNames: Object.keys(commands),
    dispatchLine: async (line: string) => {
      const message = line.trim()
      if (!message) return
      await routeMessage(message)
    },
    close: () => rl.close(),
    getPlanGraphNodes: async (live) => (isPlanGraphEnabled(config.planGraphMode) ? loadPlanGraphNodes(live) : undefined),
    getStatusIndicators: async () => {
      const indicators: string[] = []
      // Persistent context, not a notable/active state — always shown, same reasoning as the
      // spend-cap gauge below (once relevant, stays visible rather than only flashing on
      // change). fileTools is wired unconditionally in buildAssistant() (unlike shell/web/email
      // tools), so there's always an effective workspace root to show; mirrors the same
      // `config.workspaceRoot ?? process.cwd()` fallback buildAssistant() itself uses.
      indicators.push(`Workspace: ${config.workspaceRoot ?? process.cwd()}`)
      // A standing risk state, not a one-off event — worth keeping visible for the rest of the
      // session the same way dangerBanner warns once at startup (line ~349), since that startup
      // line scrolls out of view long before the session ends. Only shown when ON, mirroring
      // every other indicator here ("blank when nothing to report").
      if (config.dangerouslySkipPermissions) indicators.push('⚠ Permissions: auto-approved (dangerouslySkipPermissions)')
      if (session.lastPlanStatus !== undefined) indicators.push('Plan mode: active')
      // Persistent model/token/cost chrome (aielia_cli_formatting_plan.html Phase 1) — reuses
      // the same cumulative spendState counters /cost already reads, so fetching it here once
      // covers both the token/cost indicator and the cap-relative line below (replacing the
      // separate spendCapStatusLine() call, which would otherwise re-fetch the same state).
      indicators.push(`Model: ${config.model ?? backendDisplayModel[config.llmBackend]}`)
      const spendState = await assistant.getSpendState('cli')
      indicators.push(
        `This session: ${fmtUsage(
          spendState.cumulativeInputTokens - startupSpend.cumulativeInputTokens,
          spendState.cumulativeOutputTokens - startupSpend.cumulativeOutputTokens,
          spendState.cumulativeCostUsd - startupSpend.cumulativeCostUsd,
        )}`,
      )
      const spendCapLine = formatSpendCapStatus(spendState, { sessionCostLimitUsd: config.sessionCostLimitUsd, sessionCallLimit: config.sessionCallLimit })
      if (spendCapLine) indicators.push(spendCapLine)
      return indicators
    },
  }
}

/**
 * Phase 4 of the internal plan: `tuiMode` is resolved from the
 * same persisted-config + env-override chain every other config key uses (not just the env var
 * alone), so `/config set tuiMode enabled` works exactly like `/config set oneLoopMode enabled`
 * already does. This is a second, separate `configStore.load()` from the one `runCli()` performs
 * internally — an accepted duplication (one extra small JSON read at startup) rather than
 * threading a pre-resolved config through `runCli()`'s options, since `runCli()` must remain
 * callable on its own (tests, `non-interactive-mode.ts`) with no knowledge of this gate.
 *
 * `shouldLaunchTuiApp` (tui-mode-flag.ts) additionally requires both stdio streams to be a real
 * TTY — this repo's documented piped/scripted workflow (`printf 'msg\nexit\n' | node dist/cli.js`)
 * and every non-interactive shell always take the `runCli()` branch below regardless of the flag.
 * `runTuiApp` is imported dynamically so a disabled (the default) or non-TTY run never loads Ink
 * at all — `main()` behaves byte-for-byte as it does today in both those cases.
 */
/** A reason the assistant refuses to start (invalid configuration, unusable environment): shown to the user verbatim, exit code 1. */
export { StartupError }

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  try {
    await mainInner(argv)
  } catch (err) {
    if (!(err instanceof StartupError)) throw err
    // The real stderr, written synchronously so it is flushed before the process ends; by now any TUI capture is restored.
    process.stderr.write(`${err.message}\n`)
    process.exitCode = 1
  }
}

async function mainInner(argv: readonly string[]): Promise<void> {
  const parsed = parseCliArgs(argv)
  if (parsed.command === 'version') {
    console.log(CLI_VERSION)
    return
  }
  if (parsed.command === 'help') {
    console.log(cliHelpText(CLI_VERSION))
    return
  }
  if (parsed.command === 'update') {
    process.exitCode = await runUpdateCommand({ dryRun: parsed.dryRun })
    return
  }

  // Terms notice, before either mode starts: the full-screen UI only mounts after runCli() returns, so a prompt
  // raised inside runCli() could never be answered there. Plain readline on the real terminal does it once.
  if (process.stdin.isTTY === true && process.stdout.isTTY === true) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      await maybeShowTermsNotice({
        isInteractive: true,
        ask: (question) => new Promise<string>((resolvePrompt) => rl.question(question, (answer) => resolvePrompt(answer.trim()))),
        log: (line) => process.stdout.write(`${line}\n`),
      })
    } finally {
      rl.close()
    }
  }

  const persisted = await defaultConfigStore.load()
  const { config, overriddenKeys } = resolveConfig(persisted, defaultEnvOverrides)

  // First-run provider setup for the full-screen UI. runCli()'s own pass needs a TTY input stream, but the UI hands it an
  // inert one (and mounts only after it returns), so the setup was silently skipped there and people landed on the
  // default proxy backend. Plain readline on the real terminal runs it once here; the plain prompt keeps using runCli()'s.
  if (shouldLaunchTuiApp(config.tuiMode ?? DEFAULT_TUI_MODE, Boolean(process.stdout.isTTY), Boolean(process.stdin.isTTY))) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      await maybeRunFirstRunSetup({
        configStore: defaultConfigStore,
        persisted,
        overriddenKeys,
        isInteractive: true,
        ask: (question) => new Promise<string>((resolvePrompt) => rl.question(question, (answer) => resolvePrompt(answer.trim()))),
        log: (line) => process.stdout.write(`${line}\n`),
        testKey: (backend, key) => testApiKey(backend, key),
      })
    } finally {
      rl.close()
    }
  }

  // Startup housekeeping + passive update check. Fire-and-forget: never awaited before the prompt
  // renders, never throws (checkForUpdate resolves null on any failure), and gated off entirely for
  // non-interactive sessions and when opted out (see shouldRunPassiveUpdateCheck).
  const isSea = isRunningAsSea()
  if (isSea) cleanupStaleUpdateFiles()
  if (shouldRunPassiveUpdateCheck({ updateCheck: config.updateCheck, env: process.env, stdinIsTty: Boolean(process.stdin.isTTY) })) {
    void checkForUpdate().then((result) => {
      if (result?.updateAvailable) console.log(updateAvailableNotice(result.latestVersion, CLI_VERSION, isSea))
    })
  }

  if (shouldLaunchTuiApp(config.tuiMode ?? DEFAULT_TUI_MODE, Boolean(process.stdout.isTTY), Boolean(process.stdin.isTTY))) {
    const { runTuiApp } = await import('./tui-app.js')
    await runTuiApp()
    return
  }

  await runCli()
}

/**
 * True when `entryArg` (a `process.argv[1]` value) refers to the same file as
 * `moduleHref` (an `import.meta.url`).
 *
 * The naive check — `moduleHref === pathToFileURL(entryArg).href` — breaks
 * whenever the script is launched through the npm bin: `npx
 * @buildaharness/aielia`, a global install, or any
 * `node_modules/.bin` shim all pass a **symlink** to this file as
 * `process.argv[1]`, while Node reports `import.meta.url` as the resolved real
 * path. So resolve `entryArg` to its real path before comparing. `resolveReal`
 * is injected for tests; it defaults to `fs.realpathSync`.
 */
export function entryArgMatchesModule(
  entryArg: string | undefined,
  moduleHref: string,
  resolveReal: (p: string) => string = realpathSync,
): boolean {
  if (entryArg === undefined) return false
  try {
    return moduleHref === pathToFileURL(resolveReal(entryArg)).href
  } catch {
    return false
  }
}

function isEntryModule(): boolean {
  return entryArgMatchesModule(process.argv[1], import.meta.url)
}

// Guarded so importing this module (e.g. from cli.test.ts, which drives runCli() directly
// instead) never starts a second live REPL against the real process.stdin/stdout and the real
// ~/.buildaharness/personal-assistant data directory. Correctly resolves argv[1] vs.
// import.meta.url for `tsx src/cli.ts` and other unbundled invocations, but this comparison
// is fundamentally unreliable once this module is bundled: Vite/Rollup hoists this file's code
// into a shared chunk (tui-app.ts statically imports runCli/SelectOption from here), so
// import.meta.url inside the built dist/cli.js is that shared chunk's own URL, never
// dist/cli.js's — the guard silently evaluates false and the packaged CLI exits 0 with no
// REPL. bin.ts is the real, never-shared entry for the packaged binary (see its own comment)
// and calls main() unconditionally instead of relying on this check.
if (isEntryModule()) void main()
