import type { ChatOptions, ToolCallResult } from '../llm-client'
import type { ToolLoopHooks, ToolLoopOutcome } from './tool-loop'

// What a tool step reports to the outside while it runs and what a backend that runs its own tool loop (claude-cli) is asked: the
// step lines, the trace and debug-log entries, the fold of each outcome into the turn's live state, the gate before a call, the
// calls served on this side, and the result report. Pure ports in, the `hooks` of the tool_loop part and the call options out.
// Moved from Aielia's agent loop (`runToolIterationStep`: reportStep, reportDenied, the hooks table, the claude-cli options).
// Held by agent-loop.differential.test.ts. Shared part (parts.tool_step_wiring). No node:* and no DOM imports.

/** One step line as the app shows it. `deniedReason` is set on the second report of a call the gate refused. */
export interface ReportedToolStep {
  tool: string
  input: Record<string, unknown>
  summary: string
  deniedReason?: string
}

/** The entry that says a call ran or did not. */
export interface ToolCallTrace {
  kind: 'tool_call'
  tool: string
  ok: boolean
}

/** A debug-log entry the wiring writes. */
export interface ToolStepDebugEntry {
  kind: 'note' | 'tool_call'
  sessionId: string
  content: string
}

export interface ToolStepWiringPorts<S extends ReportedToolStep = ReportedToolStep> {
  sessionId: string
  onToolStep?: (step: S) => void
  /** The one line for a call. */
  summarize: (tool: string, input: Record<string, unknown>) => string
  trace?: (event: ToolCallTrace) => void
  debugLog?: (entry: ToolStepDebugEntry) => void
  /** A call that succeeded grounds the reply: keep what it returned (a rejected path or a tool error is not a source). */
  keepSource: (tool: string, input: Record<string, unknown>, text: string) => void
  /** Fold one outcome into the turn's live state; absent when the caller has none. */
  recordOutcome?: (outcome: ToolLoopOutcome) => void
  /** Where a failed call is reported besides the model's own conversation (default: console.error). */
  logFailure?: (call: ToolCallResult, error: unknown) => void
  /** Characters of a result kept in the debug log (default 4000). */
  debugChars?: number
}

export interface ToolStepWiring {
  /** Reports a step before the call executes. */
  reportStep(tool: string, input: Record<string, unknown>): void
  /** The second report, for a call the gate refused after it was announced. */
  reportDenied(tool: string, input: Record<string, unknown>, reason: string): void
  hooks: ToolLoopHooks
}

export function createToolStepWiring<S extends ReportedToolStep = ReportedToolStep>(ports: ToolStepWiringPorts<S>): ToolStepWiring {
  const { sessionId, onToolStep, summarize, trace, debugLog, debugChars = 4000 } = ports
  const reportStep = (tool: string, input: Record<string, unknown>): void => {
    onToolStep?.({ tool, input, summary: summarize(tool, input) } as S)
  }
  const reportDenied = (tool: string, input: Record<string, unknown>, reason: string): void => {
    onToolStep?.({ tool, input, summary: summarize(tool, input), deniedReason: reason } as S)
  }
  const failedCall = (call: ToolCallResult): void => trace?.({ kind: 'tool_call', tool: call.name, ok: false })
  return {
    reportStep,
    reportDenied,
    hooks: {
      step: reportStep,
      denied: reportDenied,
      refused: failedCall,
      stagingRejected: failedCall,
      note: (content) => debugLog?.({ kind: 'note', sessionId, content }),
      succeeded: (call, resultText) => {
        trace?.({ kind: 'tool_call', tool: call.name, ok: true })
        debugLog?.({
          kind: 'tool_call',
          sessionId,
          content: `${call.name}(${JSON.stringify(call.input)}) →\n${resultText.slice(0, debugChars)}${resultText.length > debugChars ? `\n… (truncated, ${resultText.length} chars total)` : ''}`,
        })
        ports.keepSource(call.name, call.input, resultText)
      },
      failed: (call, err, resultText) => {
        // Also logged here: no exception propagates past this point, and the model's own paraphrase of the error is rarely the real message.
        if (ports.logFailure) ports.logFailure(call, err)
        // The message only: a stack trace says nothing to the person at the screen.
        else console.error(`[tool call failed] ${call.name}: ${err instanceof Error ? err.message : String(err)}`)
        trace?.({ kind: 'tool_call', tool: call.name, ok: false })
        debugLog?.({ kind: 'tool_call', sessionId, content: `${call.name}(${JSON.stringify(call.input)}) → ${resultText}` })
      },
      outcome: (outcome) => {
        ports.recordOutcome?.(outcome)
      },
    },
  }
}

/** A group of tools the app answers itself on behalf of a backend's own loop. */
export interface ServedTools {
  tools: readonly string[]
  /** Read when the call arrives (a tool context may be set late). Declines (undefined) when false. */
  enabled: () => boolean
  /** The result becomes a source of the turn. */
  asSource: boolean
}

/** What a backend reports about a call it ran itself. */
export interface BackendToolOutcome {
  call: { name: string; input: Record<string, unknown> }
  ok: boolean
  negative: boolean
  text: string
}

export interface BackendToolOptionsPorts {
  model?: string
  onUsage?: ChatOptions['onUsage']
  /** True when the app shows steps: the backend's own steps are then announced live. */
  showSteps?: boolean
  wiring: Pick<ToolStepWiring, 'reportStep' | 'reportDenied'>
  /** The gate for a read-only call the backend is about to make; the same one the manual dispatch loop runs. */
  gate: (tool: string, input: Record<string, unknown>) => { decision: 'allow' | 'deny' | 'require_approval' | string; reason: string }
  /** Whether a gate decision lets the call proceed. Default: 'allow'. */
  allows?: (decision: string) => boolean
  served: readonly ServedTools[]
  execute: (tool: string, input: Record<string, unknown>) => Promise<string>
  keepSource: (tool: string, input: Record<string, unknown>, text: string) => void
  /** The reported outcome of a call the backend ran itself; absent when the turn has no live state. */
  recordOutcome?: (outcome: BackendToolOutcome) => void
}

/**
 * The options of the model call for a backend that runs its own tool loop: its steps shown live, the gate before each read-only call,
 * the calls served on this side (same guards as the manual loop), and the report of what each call returned. A backend without an
 * internal loop never calls these; its calls come back as tool calls and are gated inline.
 */
export function createBackendToolOptions(ports: BackendToolOptionsPorts): ChatOptions {
  const allows = ports.allows ?? ((decision: string) => decision === 'allow')
  return {
    model: ports.model,
    onToolStep: ports.showSteps ? (event) => ports.wiring.reportStep(event.tool, event.input) : undefined,
    onUsage: ports.onUsage,
    onToolProposal: async (tool, input) => {
      const policy = ports.gate(tool, input)
      if (allows(policy.decision)) return { decision: 'allow' }
      ports.wiring.reportDenied(tool, input, policy.reason)
      return { decision: 'deny', reason: policy.reason }
    },
    onToolExecute: async (tool, input) => {
      const group = ports.served.find((g) => g.tools.includes(tool))
      if (!group || !group.enabled()) return undefined
      const text = await ports.execute(tool, input)
      if (group.asSource) ports.keepSource(tool, input, text)
      return text
    },
    onToolResult: (tool, input, resultText, ok, notFound) => {
      // A missing file is the tool working and answering "no".
      ports.recordOutcome?.({ call: { name: tool, input }, ok: ok || notFound === true, negative: notFound === true, text: resultText })
      ports.keepSource(tool, input, resultText)
    },
  }
}
