import { createToolStepSummaries, stripToolServerPrefix, type ToolStepEvent } from '@buildaharness/runtime'

/**
 * Live, UI-facing tool-call event — deliberately distinct from trace-events.ts's TraceEvent
 * (`kind: 'tool_call'`), which is intentionally name/status-only telemetry safe to hand to
 * an arbitrary logging sink. This one exists purely so a front end can show "what is the
 * assistant doing right now" the way Claude Code's own CLI does, so it carries a
 * human-readable summary and the raw input.
 */
export interface AssistantToolStep extends ToolStepEvent {
  summary: string
  /**
   * Set only on a second, follow-up `onToolStep` call fired immediately after `tool-policy.ts`'s
   * `evaluateToolPolicy()` denies this exact call (see `agent-loop.ts`'s `checkToolPolicy`) — the
   * first call (this field absent) already reported the proposal itself. Without this, a denied
   * read-only tool call was invisible to the user: the model saw a "Denied by tool policy: …"
   * result, but nothing ever told the person watching the transcript that the call didn't happen
   * (report finding: "no confirmation, no denial message, nothing to distinguish 'the policy
   * allowed this' from 'there was no policy at all'").
   */
  deniedReason?: string
}

/**
 * Strips an MCP-qualified tool name (`mcp__<server>__<tool>`, how Claude Code CLI surfaces
 * a tool registered via --mcp-config) down to the bare name our own tool defs use — a
 * plain API/proxy backend's tool names never have this prefix, so this is a no-op there.
 */
export function stripMcpToolPrefix(name: string): string {
  return stripToolServerPrefix(name, 'mcp__', '__')
}

// The lines are Aielia's words; the table lookup, the fallback and the settled override are the shared tool_step_summaries part.
const summaries = createToolStepSummaries({
  inProgress: {
    read_file: (input) => `Reading ${input.path ?? '?'}`,
    list_directory: (input) => `Listing ${input.path ?? '.'}`,
    write_file: (input) => `Proposing a write to ${input.path ?? '?'}`,
    run_shell_command: (input) => `Proposing to run: ${input.command ?? '?'}`,
    web_search: (input) => `Searching the web for "${input.query ?? '?'}"`,
    fetch_url: (input) => `Fetching ${input.url ?? '?'}`,
    create_reminder: () => 'Creating a reminder',
    list_reminders: () => 'Listing reminders',
    recall_memory: (input) => (input.id ? `Recalling session ${input.id}` : 'Recalling past sessions'),
  },
  // The same step once its turn has finished: a write or command that was only "proposed" while the model was working is
  // reported as done ("Wrote …", "Ran: …"), so the transcript never says "Proposing" about something that already happened.
  settled: {
    write_file: (input) => `Wrote ${input.path ?? '?'}`,
    run_shell_command: (input) => `Ran: ${input.command ?? '?'}`,
  },
})

/**
 * One human-readable line per tool call, shared across every front end (CLI/chat-ui/desktop)
 * and every backend (the proxy's own tool loop in assistant.ts, ClaudeCliLLMClient's stream
 * parsing) so "what step is this" reads identically no matter where it's rendered.
 */
export function summarizeToolStep(tool: string, input: Record<string, unknown>): string {
  return summaries.summarize(tool, input)
}

/**
 * The same step once its turn has finished: a write or command that was only "proposed" while the model was working is
 * reported as done ("Wrote …", "Ran: …"), so the transcript never says "Proposing" about something that already happened.
 * Only call this for a step of a completed turn that was not denied (`deniedReason` unset); every other tool reads the same.
 */
export function summarizeSettledToolStep(tool: string, input: Record<string, unknown>): string {
  return summaries.summarizeSettled(tool, input)
}
