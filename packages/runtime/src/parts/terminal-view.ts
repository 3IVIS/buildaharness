// Terminal view state: the stores a terminal screen subscribes to, with no terminal, React or Ink inside. A log of committed lines plus the transient
// progress and streamed-reply regions (classified by the prefixes the app's writers use), a pending prompt the screen answers, a turn-activity tracker that keeps
// the liveness indicator honest, and the full-screen plan pane's open/close/throttle state. What is app-specific (prefixes, control-character stripping, the raw
// write that switches screens) is passed in.
import { classifyLogBlock, stripLeadingLabel, type LineClassRules, type LineKind, type ViewStore } from './view-state'

/** One captured write of the app's output: a progress line, raw streamed tokens, or committed lines. */
export type LogViewEvent =
  | { type: 'progress'; text: string }
  | { type: 'token'; text: string }
  | { type: 'line'; lines: string[]; stream: 'stdout' | 'stderr' }

/** What the log needs from the app: how its writers mark a block (`rules`) and how untrusted text loses its terminal control sequences. */
export interface LogViewConfig {
  rules: LineClassRules
  sanitize(text: string): string
}

/** One committed scrollback line. */
export interface LogViewLine {
  text: string
  kind: LineKind
  /**
   * True for every split line of a multi-line assistant reply after the first one (see
   * `handleEvent`'s own `displayText.split('\n')`) — `markdown-line.tsx`'s `ASSISTANT_BULLET`
   * belongs once at the front of the whole message, not on every wrapped line (found live: a
   * two-line write confirmation, "Wrote X."/"apple", rendered as two separate bulleted lines
   * instead of one statement). Unset (falsy) for a single-line reply or any other kind, so the
   * bullet still shows by default wherever this flag isn't threaded through.
   */
  continuation?: boolean
}

export interface LogViewState {
  /** Every permanently-committed scrollback line, oldest first — fed straight into `<Static>`. */
  lines: LogViewLine[]
  /** `writeProgress`'s current `\r`-overwritten line — shown in the transient region, never committed. */
  progressText: string
  /** `writeToken`'s not-yet-newline-terminated streamed reply text — shown in the transient region until the next committed-line event closes it out. */
  transientText: string
  /**
   * True from `beginTurn()` (called right after a chat line or a resolved approval/clarification
   * prompt is submitted) until the first `CaptureEvent` of that turn actually lands. Covers the
   * gap the comparison report flagged — "nothing shows between hitting enter and the first
   * output" — that neither `progressText` nor `transientText` can, since both start empty and
   * only a genuine harness event ever populates them.
   */
  waitingForOutput: boolean
  /**
   * True from `beginTurn()` until `endTurn()` — the whole time `dispatchLine()` is working on a turn,
   * including the long silent stretches while a model call is in flight (after a tool read, the only
   * thing on screen used to be a frozen `[step 1/15] Execution…` line, indistinguishable from a hang).
   * The liveness line is driven by this, not by `waitingForOutput`, which clears on the first event.
   */
  turnInFlight: boolean
  /** `Date.now()` of the turn's latest sign of life (`beginTurn()` or any handled event) — what the liveness line's elapsed counter counts from. Absent outside a turn. */
  lastActivityAt?: number
}

const EMPTY_LOG: LogViewState = { lines: [], progressText: '', transientText: '', waitingForOutput: false, turnInFlight: false }


/**
 * Classifies and accumulates `CaptureEvent`s (Phase 1) into the three regions Phase 3's layout
 * needs: permanent scrollback, the transient progress line, and the transient in-progress
 * streamed reply. A `'line'` event closes out whatever streamed-token text is currently pending
 * (see `cli.ts`'s `writeToken`/`handleTurn`: a streamed reply is one or more raw `'token'` writes
 * followed by exactly one final `'line'` write for the trailing hint text) — merging the two
 * before committing is what turns "Hi the|re!\n\n" (streamed "Hi the" + committed "re!\n\n") into
 * one correct committed line instead of two garbled ones.
 */
export class LogViewBridge implements ViewStore<LogViewState> {
  private lines: LogViewLine[] = []
  private progressText = ''
  private transientText = ''
  private waitingForOutput = false
  private turnInFlight = false
  private lastActivityAt: number | undefined
  private snapshot: LogViewState = EMPTY_LOG
  private listeners = new Set<() => void>()

  constructor(private readonly config: LogViewConfig) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): LogViewState => this.snapshot

  private commit(): void {
    this.snapshot = {
      lines: this.lines,
      progressText: this.progressText,
      transientText: this.transientText,
      waitingForOutput: this.waitingForOutput,
      turnInFlight: this.turnInFlight,
      lastActivityAt: this.lastActivityAt,
    }
    for (const listener of this.listeners) listener()
  }

  /** Marks the start of a turn's wait for its first output (see `TuiLogState.waitingForOutput`'s doc comment) — called by `TuiApp` right after a chat line or resolved prompt answer is submitted. */
  beginTurn(): void {
    this.waitingForOutput = true
    this.turnInFlight = true
    this.lastActivityAt = Date.now()
    this.commit()
  }

  /** A resolved approval/clarification answer: output is expected again, but it says nothing about whether a turn is in flight — `TurnActivityTracker` owns that, so a prompt answer can never leave the indicator stuck on. */
  expectOutput(): void {
    this.waitingForOutput = true
    this.commit()
  }

  /** Marks a turn in flight (idempotent); the elapsed counter counts from the first call. */
  markBusy(): void {
    if (this.turnInFlight) return
    this.turnInFlight = true
    this.lastActivityAt = Date.now()
    this.commit()
  }

  /** Marks the turn finished (its `dispatchLine()` settled) — the liveness line stops. Safe to call when no turn is in flight. */
  endTurn(): void {
    if (!this.turnInFlight && !this.waitingForOutput) return
    this.turnInFlight = false
    this.waitingForOutput = false
    this.lastActivityAt = undefined
    this.commit()
  }

  /**
   * A blank spacer line ("some margins between different conversations", later extended to "at
   * least one line spacing between the user and system messages") — called from three places in
   * `handleSubmitChat` (never from a resolved approval/clarification prompt answer, which stays
   * visually grouped with the turn it belongs to): once before a new turn's echo (separating it
   * from the previous turn's reply) and once right after it (separating the echo from whatever
   * system/tool/assistant output follows). A no-op on an empty log or if the last line is already
   * a margin, so calling it from both of those spots back-to-back across turns can't stack blank
   * lines — the "before next turn" and "after this turn" calls collapse into the same one line.
   */
  pushTurnMargin(): void {
    const last = this.lines[this.lines.length - 1]
    if (!last || last.kind === 'margin') return
    this.lines = [...this.lines, { text: '', kind: 'margin' }]
    this.commit()
  }

  /** Records a line the user just submitted (chat or a resolved prompt answer) into permanent scrollback — mirrors a real terminal's own line-echo, which the inert (non-TTY) input stream this shell uses never produces on its own. `prefix` is `''` for an ordinary chat line (no "you>" label — see `LogLineText`'s doc comment, kind `'user'`) and `'> '` for a resolved prompt answer (kind `'approval'`, its own box color — see `LogLineText` — distinct from a real chat message even though both are the user's own input), which keeps its prefix since it's answering a question printed just above it, not identifying whose turn it is. */
  pushEchoLine(prefix: string, text: string): void {
    this.lines = [...this.lines, { text: `${prefix}${text}`, kind: prefix === '' ? 'user' : 'approval' }]
    this.commit()
  }

  handleEvent(event: LogViewEvent): void {
    // Any real event closes the "waiting for first output" gap — a spinner covering it makes no
    // sense once the turn has actually started producing something.
    this.waitingForOutput = false
    if (this.turnInFlight) this.lastActivityAt = Date.now()
    if (event.type === 'progress') {
      this.progressText = this.config.sanitize(event.text)
      this.commit()
      return
    }
    if (event.type === 'token') {
      this.transientText += this.config.sanitize(event.text)
      this.commit()
      return
    }
    const streamedReplyWasOpen = this.transientText.length > 0
    const merged = this.transientText + this.config.sanitize(event.lines.join('\n'))
    const kind = classifyLogBlock(merged, streamedReplyWasOpen, event.stream, this.config.rules)
    const displayText = kind === 'assistant' ? stripLeadingLabel(merged, this.config.rules.assistantPrefix, 'one') : kind === 'plan' ? stripLeadingLabel(merged, this.config.rules.planPrefix) : merged
    // 'plan' stays one un-split LogLine (see PlanBox's doc comment) — every other kind splits
    // per-line since their own rendering (plain/dim/red text, or per-line markdown) doesn't need
    // the whole block intact the way a single bordered box does.
    this.lines =
      kind === 'plan'
        ? [...this.lines, { text: displayText, kind }]
        : // continuation is only meaningful (and only set) for 'assistant' — every other kind's
          // LogLine stays a bare { text, kind } so existing exact-shape equality checks elsewhere
          // (classifyLineKind's own test coverage) don't have to account for an unused field.
          [...this.lines, ...displayText.split('\n').map((text, i) => (kind === 'assistant' ? { text, kind, continuation: i > 0 } : { text, kind }))]
    this.transientText = ''
    // Any committed line means the progress indicator that was describing the still-in-flight
    // turn is now stale — cli.ts's own clearProgress() deliberately skips itself once a reply has
    // streamed (real-terminal reasoning: clearing would \r back onto the tail of the just-printed
    // reply and blank it — see handleTurn's `if (!streamedAnyTokens) clearProgress()` comment).
    // That reasoning doesn't apply here: the TUI's progress line lives in its own state-driven
    // transient region, decoupled from real cursor position, so nothing needs to "not corrupt" —
    // it just needs to stop displaying a step counter for a turn that has already finished.
    // Clearing on every commit is safe even when cli.ts's own clearProgress() *did* already fire
    // (writeToolStep's case): progressText is already '' then, so this is a no-op.
    this.progressText = ''
    this.commit()
    // A blank line after the assistant's own reply, mirroring the one already pushed after the
    // user's echo (pushTurnMargin's own no-op-on-consecutive-margin guard means this and the next
    // turn's pre-echo pushTurnMargin() call collapse into the same single line, never stacking).
    if (kind === 'assistant') this.pushTurnMargin()
  }
}

/**
 * The one place that decides whether the liveness indicator is on. A turn is in flight while any submitted
 * `dispatchLine()` is unsettled OR the CLI reports a turn running (covering a message that was queued mid-turn
 * — its own dispatch resolves at once — and deferred follow-up turns, which no dispatch promise covers).
 * Every exit funnels through `settle()`, called from `finally`s, so no completion path can leave it on.
 */
export class TurnActivityTracker {
  private dispatches = 0
  private cliBusy = false
  constructor(private readonly eventLog: { markBusy(): void; endTurn(): void }) {}

  /** Wraps one `dispatchLine()` call. Always settles, whether it resolves or throws. */
  async track<T>(run: () => Promise<T>): Promise<T> {
    this.dispatches++
    try {
      return await run()
    } finally {
      this.dispatches--
      this.settle()
    }
  }

  setCliBusy(busy: boolean): void {
    this.cliBusy = busy
    if (busy) this.eventLog.markBusy()
    else this.settle()
  }

  private settle(): void {
    if (this.dispatches === 0 && !this.cliBusy) this.eventLog.endTurn()
  }
}

export type PendingPrompt<O extends { label: string } = { key: string; label: string }> = { question: string; options?: O[] } | undefined

/**
 * Bridges `runCli()`'s `askYesNo`/`askLine`/`askSelect` override seam (Decision 1, extended by
 * Phase 7 for the structured selector) to Ink: each call parks a resolver and exposes the pending
 * question (and, for `askSelect`, its option list) to the component tree via `getSnapshot()`,
 * instead of the original `rl.question`-based implementation. `TuiInput`'s own `promptLabel` prop
 * (Phase 2) renders a plain-text pending question; `TuiApp` (below) renders `SelectPrompt` instead
 * whenever `pending.options` is set — this class only needs to supply the question (and options)
 * and resolve the answer, the same way for either shape.
 */
export class PromptViewBridge<O extends { key: string; label: string } = { key: string; label: string }> implements ViewStore<PendingPrompt<O>> {
  private pending: PendingPrompt<O>
  private resolve: ((answer: string) => void) | undefined
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): PendingPrompt<O> => this.pending

  constructor(private readonly sanitize: (text: string) => string) {}

  private ask(question: string, options?: O[]): Promise<string> {
    return new Promise((resolve) => {
      this.pending = {
        question: this.sanitize(question),
        options: options?.map((o) => ({ ...o, label: this.sanitize(o.label) })),
      }
      this.resolve = resolve
      for (const listener of this.listeners) listener()
    })
  }

  /** Matches `RunCliOptions.askYesNo`'s exact parsing convention (`answer.trim().toLowerCase().startsWith('y')`) — same fail-closed shape, just answered via the Ink prompt instead of `rl.question`. */
  askYesNo = (question: string): Promise<boolean> => this.ask(question).then((answer) => answer.trim().toLowerCase().startsWith('y'))

  askLine = (question: string): Promise<string> => this.ask(question)

  /** Matches `RunCliOptions.askSelect`'s contract exactly — resolves with the chosen the option's `key`, answered via `SelectPrompt` instead of `rl.question`. */
  askSelect = (question: string, options: O[]): Promise<string> => this.ask(question, options)

  submit(answer: string): void {
    const resolve = this.resolve
    this.pending = undefined
    this.resolve = undefined
    for (const listener of this.listeners) listener()
    resolve?.(answer)
  }
}

/** Escape sequences for the terminal's alternate screen. */
const ALT_SCREEN_ON = '\x1b[?1049h'
const ALT_SCREEN_OFF = '\x1b[?1049l'
/** Pause between the empty frame and the screen switch (verified in the S2 probe) so Ink's last chat frame is erased before the switch. */
const ALT_SCREEN_SETTLE_MS = 80
/** At most one pane re-render per interval, however fast progress updates arrive. */
const PLAN_GRAPH_MIN_RENDER_MS = 100

export interface PlanPaneView<N> {
  /** 'chat': normal UI. 'blank': the empty frame bracketing a screen switch. 'pane': the full-screen plan graph. */
  mode: 'chat' | 'blank' | 'pane'
  nodes: N[]
}

/**
 * State for the full-screen plan graph pane (read-only; plans/plan_visualization_plan.html, R2). Same pub/sub shape as
 * `StatusBridge`. `writeRaw` must be the UNPATCHED stdout write so `startCapture` never turns the screen-switch escape
 * sequences into log lines. Opening/closing brackets the switch with an empty Ink frame: empty frame, wait, switch, pane.
 */
export class PlanPaneBridge<N> implements ViewStore<PlanPaneView<N>> {
  private view: PlanPaneView<N> = { mode: 'chat', nodes: [] }
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private pendingNodes: N[] | undefined
  private transition: Promise<void> = Promise.resolve()

  constructor(private readonly writeRaw: (chunk: string) => void, private readonly settleMs = ALT_SCREEN_SETTLE_MS, private readonly minRenderMs = PLAN_GRAPH_MIN_RENDER_MS) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): PlanPaneView<N> => this.view

  isOpen(): boolean {
    return this.view.mode !== 'chat'
  }

  private set(view: PlanPaneView<N>): void {
    this.view = view
    for (const listener of this.listeners) listener()
  }

  private sleep(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.settleMs))
  }

  open(nodes: N[]): Promise<void> {
    this.transition = this.transition.then(async () => {
      if (this.view.mode !== 'chat') {
        this.update(nodes)
        return
      }
      this.set({ mode: 'blank', nodes })
      await this.sleep()
      this.writeRaw(ALT_SCREEN_ON)
      this.set({ mode: 'pane', nodes: this.pendingNodes ?? nodes })
      this.pendingNodes = undefined
    })
    return this.transition
  }

  close(): Promise<void> {
    this.transition = this.transition.then(async () => {
      if (this.view.mode === 'chat') return
      this.clearTimer()
      this.set({ mode: 'blank', nodes: this.view.nodes })
      await this.sleep()
      this.writeRaw(ALT_SCREEN_OFF)
      this.set({ mode: 'chat', nodes: [] })
    })
    return this.transition
  }

  /** Synchronous leave for process exit: restores the main screen without waiting. */
  restore(): void {
    this.clearTimer()
    if (this.view.mode === 'pane') this.writeRaw(ALT_SCREEN_OFF)
    this.view = { mode: 'chat', nodes: [] }
  }

  /** Throttled node update: the first goes through at once, later ones coalesce to the newest within `minRenderMs`. Identical content is ignored. */
  update(nodes: N[]): void {
    if (this.view.mode === 'chat') return
    if (this.view.mode === 'blank') {
      this.pendingNodes = nodes
      return
    }
    if (this.timer) {
      this.pendingNodes = nodes
      return
    }
    this.apply(nodes)
    this.timer = setTimeout(() => this.flush(), this.minRenderMs)
  }

  private apply(nodes: N[]): void {
    if (this.view.mode !== 'pane' || JSON.stringify(nodes) === JSON.stringify(this.view.nodes)) return
    this.set({ mode: 'pane', nodes })
  }

  private flush(): void {
    this.timer = undefined
    const next = this.pendingNodes
    this.pendingNodes = undefined
    if (next) {
      this.apply(next)
      this.timer = setTimeout(() => this.flush(), this.minRenderMs)
    }
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.pendingNodes = undefined
  }
}
