import { Readable, Writable } from 'node:stream'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Box, Static, Text, render as inkRender, useInput, useWindowSize } from 'ink'
import { runCli, type CliInstance, type RunCliOptions, type SelectOption } from './cli.js'
import { startCapture } from './tui-output-capture.js'
import { TuiInput } from './tui-input.js'
import { SelectPrompt } from './ink-select-prompt.js'
import { ICONS, PLAN_LINE_PREFIX } from './cli-icons.js'
import { PlanGraphPane } from './PlanGraphPane.js'
import type { VizNode } from '@buildaharness/runtime'
import { stripTerminalControls } from '@buildaharness/app-node'
import { echoChatTurn, formatLivenessLabel, LIVENESS_COUNTER_AFTER_S, LogViewBridge, PlanPaneBridge, PromptViewBridge, refreshStatusAndPlan, SettableViewStore, stripLeadingLabel, TurnActivityTracker, type LogViewLine, type LogViewState, type PendingPrompt, type PlanPaneView } from '@buildaharness/runtime'
import { renderMarkdownLine, renderDiffLine, renderNeedsApprovalLine } from './markdown-line.js'

// "Indent everything coming from the assistant" — a uniform left margin on every assistant-reply
// line, separate from (and additive with) formatWriteDiff()'s own DIFF_INDENT baked into diff
// content: a diff line already starts with two of its own spaces, so wrapping it in this padding
// too makes it sit visibly deeper than plain prose in the same reply — "the code" (diff/code
// content) reads as more indented than ordinary text without a separate, parallel indent scheme.
const ASSISTANT_INDENT_WIDTH = 2

/**
 * A minimal pub/sub store, one per piece of state the Ink tree needs — deliberately not React
 * state, because the values that drive it arrive from outside React entirely: `startCapture`
 * (Phase 1) calls its `onEvent` callback synchronously from a monkey-patched `console.log`/
 * `process.stdout.write`, and `askYesNo`/`askLine` (Decision 1's override seam) are plain
 * functions handed to `runCli()` before any component has mounted. `useSyncExternalStore` is the
 * React-correct way to subscribe a component to state that's mutated from outside React's own
 * render cycle, without the chicken-and-egg problem of needing a `setState` that only exists
 * after the first render.
 */
interface Store<T> {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => T
}

function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

/**
 * Which visual style a committed scrollback line gets (this task's ask: "different formats for
 * user text vs aielia response vs tool call details"). `'margin'` is a blank spacer line between
 * turns, not a real writer's output — kept as its own kind rather than reusing `'system'` so
 * rendering never has to guess a blank line's intent from empty text alone.
 */
export type LineKind = 'user' | 'assistant' | 'tool' | 'error' | 'system' | 'margin' | 'plan' | 'approval'

/** One committed scrollback line (the shared part's `LogViewLine`). */
export type LogLine = LogViewLine
/** What the Ink tree renders from the log (the shared part's `LogViewState`). */
export type TuiLogState = LogViewState

/** `writeToolStep`'s own indent+glyph (see cli.ts's `toolStepIcon`/cli-icons.ts) — matched after trimming so a `'line'` event's kind survives cli.ts adding/removing leading whitespace. Three possible glyphs since cli-icons.ts distinguishes a routine tool step, one that's itself proposing a state-changing action, and one `tool-policy.ts` denied before it executed — all three still classify as the same `'tool'` LineKind here, just with a different leading icon. */
const TOOL_STEP_PREFIXES = [ICONS.toolStep, ICONS.proposalStep, ICONS.deniedStep]
/** cli.ts hardcodes this literal label for every assistant-reply write, streamed or not (`writeToken`'s opening write and the non-streaming `console.log` fallback both start with it) — see this class's `handleEvent` doc comment for why streaming state alone isn't a reliable-enough signal on its own. */
const ASSISTANT_REPLY_PREFIX = 'Aielia>'

/** Strips the "Aielia>" reply label (and a leading blank-line artifact) from the streamed text still being typed, so it reads as just the reply. */
function stripAssistantLabel(text: string): string {
  return stripLeadingLabel(text, ASSISTANT_REPLY_PREFIX, 'one')
}

/** The log bridge with Aielia's own markers: the prefixes its writers use and the terminal-control stripping of app-node. */
export class EventLogBridge extends LogViewBridge {
  constructor() {
    super({ rules: { planPrefix: PLAN_LINE_PREFIX, assistantPrefix: ASSISTANT_REPLY_PREFIX, toolPrefixes: TOOL_STEP_PREFIXES }, sanitize: stripTerminalControls })
  }
}

export { TurnActivityTracker }

export type { PendingPrompt }

/** `runCli()`'s `askYesNo`/`askLine`/`askSelect` override seam answered through Ink: the shared part's prompt bridge with app-node's terminal-control stripping. */
export class PromptBridge extends PromptViewBridge<SelectOption> {
  constructor() {
    super(stripTerminalControls)
  }
}

/** The status line's short indicator list (Phase 3 step 5) — polled from `CliInstance.getStatusIndicators()` after every dispatched line, since plan/spend-cap state only changes as a side effect of a turn. */
export class StatusBridge extends SettableViewStore<string[]> {
  constructor() {
    super([])
  }
}

/** Keys typed ahead during the turn are ignored for this long after an approval selector appears (see SelectPrompt's armDelayMs). */
const SELECT_ARM_DELAY_MS = 400

export type PlanGraphView = PlanPaneView<VizNode>

/** State for the full-screen plan graph pane (read-only; plans/plan_visualization_plan.html, R2): the shared part's pane bridge over plan nodes. */
export class PlanGraphBridge extends PlanPaneBridge<VizNode> {}

/** Stand-in store for when no plan graph bridge is wired: always the chat view. */
const NO_PLAN_GRAPH: Store<PlanGraphView> = { subscribe: () => () => {}, getSnapshot: (() => { const v: PlanGraphView = { mode: 'chat', nodes: [] }; return () => v })() }

export interface TuiAppProps {
  eventLog: EventLogBridge
  prompt: PromptBridge
  status: StatusBridge
  /** Optional: absent means the plan graph pane can never open (flag-off wiring). */
  planGraph?: PlanGraphBridge
  onSubmitChat: (line: string) => void
  onExit: () => void
  /** Overrides the live terminal width for tests — same seam `TuiInput` already accepts. */
  columns?: number
}

/**
 * One committed scrollback line, styled by `LineKind` (this task's ask: "different formats for
 * user text vs aielia response vs tool call details"). Several earlier versions are worth
 * recording since they were each explicit feedback, not guesses: (1) colored 'user'/'assistant'
 * cyan/green — rejected as arbitrary; (2) dropped color for bold-only-on-the-label-line —
 * rejected in favor of dropping the "you>"/"Aielia>" labels themselves entirely (see
 * `stripAssistantLabel` — the label text no longer exists in `'assistant'`-kind text at all, and
 * `'user'`-kind text is pushed with no prefix in chat mode — `EventLogBridge.pushEchoLine`'s doc
 * comment); (3) a dark gray foreground, then (4) a dark gray *background* highlight band instead
 * (through three shades — plain 'gray', then near-black, then a midpoint — before the whole
 * background-band approach was set aside); (5) **current**: a bordered `<Box>` around the user's
 * own text, echoing `TuiInput`'s own box chrome (round border, `paddingX={1}`) but in a muted gray
 * border instead of the live input box's cyan, so a past message reads as "the same kind of
 * thing, already said" rather than "still being typed." Ink's `Box` fills the parent's width by
 * default (no explicit `width` set, same as `TuiInput`'s own box), so this box's border
 * automatically spans the same width as the live input box below it with no manual padding
 * needed. Position — the old label used to carry — is now conveyed by `pushTurnMargin`'s
 * blank-line spacing instead. `'tool'`/`'error'` still use dim/red respectively — not what the
 * feedback was about (a functional error signal, not a stylistic user/assistant split). A
 * `'margin'` line renders a bare blank row (a real space, not empty — Ink/terminal rows with
 * truly empty text can collapse to zero width, the same reasoning `TuiInput` already applies to
 * its own empty draft rows).
 */
/**
 * `width` is passed explicitly (from `TuiApp`'s own `columns ?? windowSize.columns`, the same
 * value the separator and `TuiInput`'s box use) rather than relying on `Box`'s usual
 * fill-parent-width default — confirmed live that a `<Static>` item's `Box` sizes to its content
 * instead of stretching, unlike a `Box` in the main persistent tree (`TuiInput`'s own), so without
 * this every message box shrink-wrapped to its own text length instead of matching the input box.
 */
function UserMessageBox({ text, width, borderColor = 'gray' }: { text: string; width: number; borderColor?: string }): React.JSX.Element {
  return (
    <Box borderStyle="round" borderColor={borderColor} flexDirection="column" paddingX={1} width={width}>
      {text.split('\n').map((line, i) => (
        <Text key={i}>{line.length > 0 ? line : ' '}</Text>
      ))}
    </Box>
  )
}

/**
 * Phase 6 of the CLI formatting plan ("distinct plan-mode UI") — a dedicated bordered widget for
 * `cli.ts`'s `printPlan()` status block, the same "one box around the whole multi-line text"
 * pattern {@link UserMessageBox} already uses (see `EventLogBridge.handleEvent`'s `kind === 'plan'`
 * branch, which — unlike every other kind — pushes the whole block as one un-split `LogLine` so
 * this component receives it intact instead of one already-split line at a time). Cyan border
 * distinguishes it from the user box's gray without introducing a new color for its own sake — cyan
 * is `TuiInput`'s own live-input border color, so a plan box reads as "structured, awaiting your
 * attention" the same way the input box does. The header line (`Plan: … % complete`, always first —
 * see `formatPlanProgress`/`printPlan`) is bolded for a lightweight title, without the separate
 * "Updated Plan" banner line Codex uses, since `formatPlanProgress`'s own first line already serves
 * that purpose and a second title would be redundant.
 */
function PlanBox({ text, width }: { text: string; width: number }): React.JSX.Element {
  return (
    <Box borderStyle="round" borderColor="cyan" flexDirection="column" paddingX={1} width={width}>
      {text.split('\n').map((line, i) => (
        <Text key={i} bold={i === 0}>{line.length > 0 ? line : ' '}</Text>
      ))}
    </Box>
  )
}

function LogLineText({ line, width }: { line: LogLine; width: number }): React.JSX.Element {
  switch (line.kind) {
    case 'user':
      return <UserMessageBox text={line.text} width={width} />
    // A resolved approval/clarification-prompt answer (pushEchoLine's '> ' prefix case) — same
    // box shape as a real chat message, but a distinct light-green border (was reusing 'user''s
    // gray, indistinguishable from an actual message the person typed) so a permission decision
    // reads as its own kind of record, not "something I said."
    case 'approval':
      return <UserMessageBox text={line.text} width={width} borderColor="greenBright" />
    // Basic markdown (headers, `- [ ]`/`- [x]` checkboxes, **bold**, `code`) rendered for the
    // assistant's own reply text only (see markdown-line.tsx) — system output (banner, /help,
    // /status, etc.) is left as plain text since it's already deterministic, controlled prose
    // with no markdown of its own to render.
    case 'assistant':
      return (
        <Box paddingLeft={ASSISTANT_INDENT_WIDTH}>
          {renderMarkdownLine(line.text, 0, line.continuation)}
        </Box>
      )
    case 'plan':
      return <PlanBox text={line.text} width={width} />
    case 'system':
      // The pre-approval write/edit preview ("[needs approval — write] Proposes writing to
      // X:\n<diff>") is system-classified, not assistant-classified — this is the other
      // LogLine kind a formatWriteDiff() string reaches (see renderDiffLine's own doc comment).
      // Checked before renderNeedsApprovalLine since the two can never both match the same line
      // (a diff line never starts with the literal "[needs approval" tag) — order is arbitrary.
      return renderDiffLine(line.text, 0) ?? renderNeedsApprovalLine(line.text, 0) ?? <Text>{line.text}</Text>
    case 'tool':
      return <Text dimColor>{line.text}</Text>
    case 'error':
      return <Text color="red">{line.text}</Text>
    case 'margin':
      return <Text> </Text>
  }
}

/** Braille frames for {@link Spinner} — the same cycle `cli-spinner`/`ora`'s default `dots` style uses, hand-rolled here since no spinner dependency exists in this package (Ink-native, no new dependency, matching this phase's other items). */
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
/** How often the spinner advances a frame — fast enough to read as "alive," slow enough not to flood a redraw-on-every-frame terminal. */
const SPINNER_INTERVAL_MS = 80

export { formatLivenessLabel }

/**
 * The liveness indicator: shown for as long as a turn is in flight and nothing is streaming, so a
 * working turn (a model call that takes 30-200 s after a tool read) is visibly different from a hung
 * one — to a person and to a screen-quiet detector alike, since the spinner frame and the elapsed
 * counter both keep changing. Replaces the former first-output-only "Thinking…" (report finding:
 * "nothing shows... no spinner, no status line, unlike Pi/Codex"); it stays under the progress line
 * rather than hiding when one arrives. Waits while a reply is streaming (it reappears once the stream has been quiet
 * for a few seconds, for the turn's post-reply work), and stops when a prompt needs the user or the turn ends (see `EventLogBridge.endTurn`).
 */
function Spinner({ since, hasProgress, quietOnly = false }: { since: number | undefined; hasProgress: boolean; quietOnly?: boolean }): React.JSX.Element | null {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setFrame((f) => (f + 1) % SPINNER_FRAMES.length), SPINNER_INTERVAL_MS)
    return () => clearInterval(id)
  }, [])
  // While reply text is on screen the line stays away until the stream has been silent for a moment: the reply is shown as it
  // streams, but the turn is not over until its audit, any correction retry and the next-step call have returned, and that
  // stretch used to look like a finished turn (benchmark scenarios 05, 10: 90+ s of nothing under the last line of the reply).
  if (quietOnly && since !== undefined && Date.now() - since < LIVENESS_COUNTER_AFTER_S * 1000) return null
  return (
    <Text dimColor>
      {SPINNER_FRAMES[frame]} {formatLivenessLabel(since === undefined ? 0 : Date.now() - since, hasProgress)}
    </Text>
  )
}

/** The reserved status line (Phase 3 step 5) — each indicator its own `<Text>` so a `⚠`-prefixed warning (currently only the dangerouslySkipPermissions notice) can stand out in yellow while the rest stay dim, without string-parsing a single joined line. */
function StatusLine({ indicators }: { indicators: string[] }): React.JSX.Element {
  return (
    <Text>
      {indicators.map((indicator, index) => (
        <Text key={indicator}>
          {index > 0 ? '   ' : ''}
          <Text color={indicator.startsWith('⚠') ? 'yellow' : undefined} dimColor={!indicator.startsWith('⚠')}>
            {indicator}
          </Text>
        </Text>
      ))}
    </Text>
  )
}

/**
 * The top-level Ink app (Phase 3): a `<Static>` scrollback of every committed line, a transient
 * region for the in-progress progress line/streamed reply, a one-row separator, the Phase 2
 * multiline input box pinned to the bottom, and a reserved status line under that. Composition
 * only — command parsing/dispatch stays entirely inside `cli.ts`'s `dispatchLine()` (Decision 1),
 * and this component never re-implements it.
 */
export function TuiApp(props: TuiAppProps): React.JSX.Element {
  const { eventLog, prompt, status, planGraph, onSubmitChat, onExit, columns } = props
  const log = useStore(eventLog)
  const pending = useStore(prompt)
  const statusIndicators = useStore(status)
  const windowSize = useWindowSize()
  const width = columns ?? windowSize.columns
  const graphView = useStore(planGraph ?? NO_PLAN_GRAPH)
  // While the pane (or its screen-switch frame) is up, no new scrollback may print: Static output would land on the alternate screen.
  const frozenLines = useRef(0)
  if (graphView.mode === 'chat') frozenLines.current = log.lines.length

  // Always active, regardless of chat-vs-prompt mode — Ctrl+C must exit either way, unlike
  // TuiInput's own useInput, which deliberately ignores every ctrl/meta/tab/escape key (its
  // job is draft editing, not process control).
  useInput((input, key) => {
    if (key.ctrl && input === 'c') onExit()
  })

  const handleSubmitChat = useCallback(
    (line: string) => {
      // Only a genuine new chat turn gets blank margins around it (echoChatTurn); a resolved approval/clarification answer (handleSubmitPrompt below) stays grouped with its turn.
      echoChatTurn(eventLog, line)
      onSubmitChat(line)
    },
    [eventLog, onSubmitChat],
  )

  const handleSubmitPrompt = useCallback(
    (line: string) => {
      // Commit the question alongside its answer (Phase 2) — `pending.question` only lives in
      // `PromptBridge` state and disappears the instant `prompt.submit()` clears it below, so
      // without this the resolved prompt (e.g. "Run this command? (y/N)") would vanish from
      // scrollback entirely, leaving only the bare answer echo with no context for what it
      // answered. Falls back to the bare answer if `pending` is somehow already cleared (Enter
      // fired with no promptLabel), which shouldn't happen since `TuiInput` only calls
      // `onSubmitPrompt` when `promptLabel` is set.
      // `.trimEnd()` — every real `askYesNo`/`askLine` question text ends with a trailing space
      // (e.g. `'Proceed? (y/N) '`), a holdover from the old `rl.question()` flow where the answer
      // was typed inline right after it; here it'd otherwise double up with the arrow's own
      // leading space.
      // For an `askSelect` answer, `line` is the chosen option's raw `key` (e.g. `'a'`) — look up
      // its `label` so the persistent record reads "Proceed? → Yes, don't ask again this session"
      // rather than the bare, less legible key.
      const displayAnswer = pending?.options?.find((option) => option.key === line)?.label ?? line
      eventLog.pushEchoLine('> ', pending?.question !== undefined ? `${pending.question.trimEnd()} → ${displayAnswer}` : line)
      eventLog.expectOutput()
      prompt.submit(line)
    },
    [eventLog, prompt, pending],
  )

  const closePane = useCallback(() => {
    void planGraph?.close()
  }, [planGraph])

  const hasTransient = log.progressText.length > 0 || log.transientText.length > 0
  // Alive-but-quiet: a turn is in flight and nobody is being asked a question. While a reply is streaming the line waits for a pause (see Spinner).
  const showSpinner = (log.turnInFlight || log.waitingForOutput) && !pending

  const staticItems = graphView.mode === 'chat' ? log.lines : log.lines.slice(0, frozenLines.current)
  // One row short of the viewport on purpose: Ink treats a frame as fullscreen at height >= rows, and leaving fullscreen emits
  // clearTerminal (which includes ESC[3J, erasing the user's scrollback). Never reaching that height keeps close lossless.
  const paneRows = Math.max(3, (windowSize.rows ?? 24) - 1)
  if (graphView.mode !== 'chat') {
    // An approval prompt takes priority: the pane stays drawn but stops reading keys, and the prompt is shown below it.
    const promptRows = pending ? Math.min(10, Math.floor(paneRows / 2)) : 0
    return (
      <Box flexDirection="column">
        <Static items={staticItems}>{(line, index) => <LogLineText key={index} line={line} width={width} />}</Static>
        {graphView.mode === 'pane' && (
          <PlanGraphPane nodes={graphView.nodes} columns={width} rows={paneRows - promptRows} active={!pending} color={!process.env.NO_COLOR} onClose={closePane} />
        )}
        {graphView.mode === 'pane' && pending?.options && <SelectPrompt question={pending.question} options={pending.options} onSubmit={handleSubmitPrompt} armDelayMs={SELECT_ARM_DELAY_MS} />}
        {graphView.mode === 'pane' && pending && !pending.options && (
          <TuiInput promptLabel={pending.question} onSubmitChat={handleSubmitChat} onSubmitPrompt={handleSubmitPrompt} columns={columns} />
        )}
      </Box>
    )
  }

  // Until the log fills the screen, push the live region down so the input box sits on the bottom rows, under the banner at the top.
  const usedRows = staticItems.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.text.length / Math.max(1, width))) + (line.kind === 'user' || line.kind === 'plan' || line.kind === 'approval' ? 2 : 0), 0)
  const statusRows = Math.max(1, Math.ceil(statusIndicators.reduce((sum, indicator) => sum + indicator.length + 3, 0) / Math.max(1, width)) + 1)
  const liveRows = (hasTransient ? 1 + log.progressText.split('\n').length + log.transientText.split('\n').length : 0) + 1 + 3 + statusRows
  const fillerRows = Math.max(0, (windowSize.rows ?? 24) - 1 - usedRows - liveRows)

  return (
    <Box flexDirection="column">
      <Static items={staticItems}>{(line, index) => <LogLineText key={index} line={line} width={width} />}</Static>
      {fillerRows > 0 && <Box height={fillerRows} />}
      {hasTransient && (
        <Box flexDirection="column">
          {log.progressText.length > 0 && <Text dimColor>{log.progressText}</Text>}
          {log.transientText.length > 0 && <Text>{stripAssistantLabel(log.transientText)}</Text>}
        </Box>
      )}
      {showSpinner && <Spinner since={log.lastActivityAt} hasProgress={log.progressText.length > 0} quietOnly={log.transientText.length > 0} />}
      <Text dimColor>{'─'.repeat(Math.max(1, width))}</Text>
      {pending?.options ? (
        <SelectPrompt question={pending.question} options={pending.options} onSubmit={handleSubmitPrompt} armDelayMs={SELECT_ARM_DELAY_MS} />
      ) : (
        <TuiInput
          promptLabel={pending?.question}
          onSubmitChat={handleSubmitChat}
          onSubmitPrompt={handleSubmitPrompt}
          columns={columns}
        />
      )}
      <StatusLine indicators={statusIndicators} />
    </Box>
  )
}

/**
 * `startCapture` (Phase 1) monkey-patches the *global* `process.stdout.write` so it can intercept
 * `cli.ts`'s ~108 existing call sites without touching each one (Decision 1) — but Ink itself also
 * paints every frame through that same global `process.stdout.write` by default. Left unpatched,
 * Ink's own frame writes would loop back through `startCapture`'s `onEvent` into
 * `EventLogBridge.handleEvent`/`commit()`, which notifies the very `TuiApp` subscribers that
 * caused the frame in the first place — triggering another render, another write, another event,
 * forever, until React's update-depth guard throws `Maximum update depth exceeded`. This wraps the
 * *real* `process.stdout` in a `Proxy` that resolves every property normally (so `columns`,
 * `isTTY`, `on('resize', …)` etc. all still hit the genuine stream, preserving correct `this`
 * binding for its internal EventEmitter state) except `write`, which is pinned to the pristine
 * function captured *before* `startCapture` ran — so Ink paints the real terminal directly and
 * never re-enters the capture/bridge loop.
 */
function createUnpatchedStdout(originalWrite: NodeJS.WriteStream['write']): NodeJS.WriteStream {
  return new Proxy(process.stdout, {
    get(target, prop, receiver) {
      if (prop === 'write') return originalWrite.bind(target)
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * Inert stand-ins for `RunCliOptions.input`/`.output`: the Ink shell drives every chat line
 * through `CliInstance.dispatchLine()` and every approval/clarification prompt through
 * `PromptBridge` (Decision 1's override seam), so `runCli()`'s own internal `readline` interface
 * never needs to read real keystrokes or write real prompts — Ink owns the real terminal
 * exclusively (raw mode for keystrokes, direct ANSI writes for frames). Leaving `runCli()`'s
 * `createInterface({ input: process.stdin, output: process.stdout })` default in place here
 * would fight Ink for both: `readline` auto-enables terminal/raw mode whenever its `output` is a
 * TTY, which would race Ink's own `setRawMode` calls on the same `stdin`. Neither stream declares
 * `isTTY`, so `createInterface`'s terminal-mode auto-detection (`Boolean(output.isTTY)`) comes
 * out false and it never tries.
 */
function createInertStreams(): { input: NodeJS.ReadableStream; output: NodeJS.WritableStream } {
  const input = new Readable({ read: () => {} })
  const output = new Writable({
    write: (_chunk, _encoding, callback) => callback(),
  })
  return { input, output }
}

const QUIT_PAINT_MS = 100

export type RunTuiAppOptions = Omit<RunCliOptions, 'askYesNo' | 'askLine' | 'askSelect'>

/**
 * Constructs `runCli()` wired to this file's Ink shell (Phase 4 calls this once, behind the
 * `tuiMode` rollout flag) and renders it. Resolves once the user exits (Ctrl+C — see `TuiApp`'s
 * `onExit`), after the same graceful-exit steps `cli.ts`'s own `rl.on('SIGINT', ...)` handler
 * performs: restore the captured `console`/`process.stdout`, close the underlying `CliInstance`,
 * then exit the process.
 */
export async function runTuiApp(options: RunTuiAppOptions = {}): Promise<void> {
  const eventLog = new EventLogBridge()
  const prompt = new PromptBridge()
  const status = new StatusBridge()

  // Captured before startCapture patches process.stdout.write — this is the pristine function
  // Ink itself will paint frames through (see createUnpatchedStdout's doc comment above).
  const originalWrite = process.stdout.write.bind(process.stdout)

  // Start from a clean screen with the cursor at the top-left so the welcome banner is the first thing shown; TuiApp's filler pins
  // the input box to the bottom. Scrollback is kept (no 3J).
  if (process.stdout.isTTY) {
    originalWrite('\x1b[2J\x1b[H')
  }

  // Started before runCli() is ever called — runCli() itself prints the startup banner
  // (backend, capabilities, undo-log carryover) via plain console.log, which must land in the
  // Static scrollback like everything else, not leak to the real terminal underneath Ink's frame.
  const activity = new TurnActivityTracker(eventLog)
  const restoreCapture = startCapture((event) => eventLog.handleEvent(event))
  // Screen-switch escapes go through the unpatched write, never the captured one (see PlanGraphBridge).
  const planGraph = new PlanGraphBridge((chunk) => void originalWrite(chunk))
  let instanceRef: CliInstance | undefined
  // `exit`, `/exit` and `/quit` close the CLI underneath; the screen has to end with it. Set once the app is up.
  let quit = (): void => {}

  let instance: CliInstance
  try {
    const inert = createInertStreams()
    instance = await runCli({
      ...options,
      onQuit: () => quit(),
      onTurnBusyChange: (busy) => activity.setCliBusy(busy),
      openPlanGraph: (nodes) => void planGraph.open(nodes),
      onPlanProgress: (tasks) => {
        if (planGraph.isOpen()) void instanceRef?.getPlanGraphNodes(tasks).then((nodes) => nodes && planGraph.update(nodes))
      },
      input: options.input ?? inert.input,
      output: options.output ?? inert.output,
      askYesNo: prompt.askYesNo,
      askLine: prompt.askLine,
      askSelect: prompt.askSelect,
    })
  } catch (err) {
    restoreCapture()
    throw err
  }

  instanceRef = instance
  const refreshStatus = (): Promise<void> => refreshStatusAndPlan({
    indicators: () => instance.getStatusIndicators(), setStatus: (i) => status.set(i),
    planOpen: () => planGraph.isOpen(), planNodes: () => instance.getPlanGraphNodes(), updatePlan: (n) => planGraph.update(n),
  })
  await refreshStatus()

  const handleSubmitChat = (line: string): void => {
    void activity.track(async () => {
      await instance.dispatchLine(line)
      await refreshStatus()
    })
  }

  let exiting = false
  const exit = (): void => {
    if (exiting) return
    exiting = true
    planGraph.restore()
    restoreCapture()
    instance.close()
    app.unmount()
    process.exit(0)
  }

  const app = inkRender(<TuiApp eventLog={eventLog} prompt={prompt} status={status} planGraph={planGraph} onSubmitChat={handleSubmitChat} onExit={exit} />, {
    // Phase 1's startCapture already routes every console.log/process.stdout.write call into
    // eventLog — ink's own patchConsole would double-intercept the same calls with a competing
    // mechanism (writing them above its own Static area independently), not compose with it.
    patchConsole: false,
    exitOnCtrlC: false,
    // Bypass startCapture's patched process.stdout.write for Ink's own frame painting — see
    // createUnpatchedStdout's doc comment for why leaving this as the default (real
    // process.stdout, whose .write is the patched one) causes an infinite render loop.
    stdout: createUnpatchedStdout(originalWrite),
  })

  // After the next frame, so that "Exiting." is on screen.
  quit = () => void setTimeout(exit, QUIT_PAINT_MS)

  await app.waitUntilExit()
}
