/**
 * The shape every tool of a stdio tool server shares: the result shape, a gated read-only call (ask the parent, refuse on deny,
 * run, report the outcome, report and return an error on a throw), and the eval harness's injected failures. The tool table, its
 * descriptions and the wording stay in the server.
 */
export interface ToolServerResult {
  content: { type: 'text'; text: string }[]
  isError?: true
}

export const toolText = (text: string): ToolServerResult => ({ content: [{ type: 'text', text }] })
export const toolError = (text: string): ToolServerResult => ({ content: [{ type: 'text', text }], isError: true })
export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export interface GatedToolPorts {
  requestToolGate(tool: string, input: unknown): Promise<{ decision: string; reason?: string }>
  reportToolResult(tool: string, input: unknown, text: string, ok?: boolean, notFound?: boolean): Promise<void>
  /** Wording of a refusal. Default `Denied: <reason>`. */
  denied?(reason: string | undefined): string
}

export interface GatedOutcome {
  text: string
  isError?: boolean
  /** Report the result to the parent: the call's ok flag (default: not isError) and whether it was a negative answer. Left out: nothing is reported. */
  report?: { ok?: boolean; notFound?: boolean }
}

/** Runs `run` behind the gate. A deny refuses; a throw is reported as a failed call and returned as `Error: <message>`. */
export async function runGatedTool(ports: GatedToolPorts, tool: string, input: unknown, run: () => Promise<GatedOutcome>): Promise<ToolServerResult> {
  try {
    const gate = await ports.requestToolGate(tool, input)
    if (gate.decision === 'deny') {
      return toolError((ports.denied ?? ((r) => `Denied: ${r ?? 'not permitted by tool policy'}`))(gate.reason))
    }
    const outcome = await run()
    if (outcome.report) await ports.reportToolResult(tool, input, outcome.text, outcome.report.ok ?? !outcome.isError, outcome.report.notFound === true)
    return outcome.isError ? toolError(outcome.text) : toolText(outcome.text)
  } catch (err) {
    const text = `Error: ${errorMessage(err)}`
    await ports.reportToolResult(tool, input, text, false)
    return toolError(text)
  }
}

export const DEFAULT_INJECTED_FAILURE_SYMPTOM = 'injected: persistent tool failure (ETIMEDOUT)'

/**
 * Eval harness only. `BENCHMARK_TOOL_FAILURE` (JSON `{"remaining": N, "symptom": "..."}`) makes the first N calls of this process
 * fail with the symptom; unset (the product case) it is inert.
 */
export type ToolFailureInjector = ReturnType<typeof createToolFailureInjector>

export function createToolFailureInjector() {
  let taken = 0
  return {
    reset(): void {
      taken = 0
    },
    take(env: Record<string, string | undefined>): string | undefined {
      const raw = env.BENCHMARK_TOOL_FAILURE
      if (!raw) return undefined
      let spec: { remaining?: unknown; symptom?: unknown } | undefined
      try {
        spec = JSON.parse(raw)
      } catch {
        return undefined
      }
      if (!spec || !(Number(spec.remaining) > taken)) return undefined
      taken += 1
      return typeof spec.symptom === 'string' && spec.symptom ? spec.symptom : DEFAULT_INJECTED_FAILURE_SYMPTOM
    },
  }
}
