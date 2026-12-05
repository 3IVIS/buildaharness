// One human-readable line per tool call, from a table the app supplies (tool name to summariser), the same on every surface and
// every backend. A tool the table does not know reads `Calling <tool>`. A second table says what the line reads once the turn is
// over (a write or a command only "proposed" while the model worked is reported as done). Also strips a tool-server prefix from a
// qualified tool name. Pure: no node:* and no DOM imports.

export type ToolStepSummariser = (input: Record<string, unknown>) => string

export interface ToolStepSummaries {
  /** The line while the call is under way. */
  summarize(tool: string, input: Record<string, unknown>): string
  /** The line once the turn finished and the call was not denied; every tool without a settled entry reads as `summarize` does. */
  summarizeSettled(tool: string, input: Record<string, unknown>): string
}

export function createToolStepSummaries(config: {
  inProgress: Readonly<Record<string, ToolStepSummariser>>
  settled?: Readonly<Record<string, ToolStepSummariser>>
  /** The line for a tool the table does not know. Default `Calling <tool>`. */
  fallback?: (tool: string) => string
}): ToolStepSummaries {
  const has = (table: Readonly<Record<string, unknown>>, tool: string): boolean => Object.prototype.hasOwnProperty.call(table, tool)
  const summarize: ToolStepSummaries['summarize'] = (tool, input) =>
    has(config.inProgress, tool) ? config.inProgress[tool](input) : (config.fallback ?? ((t) => `Calling ${t}`))(tool)
  return {
    summarize,
    summarizeSettled: (tool, input) => (config.settled && has(config.settled, tool) ? config.settled[tool](input) : summarize(tool, input)),
  }
}

/**
 * The bare tool name of a qualified one (`<prefix><server><separator><tool>`, how a tool registered through a tool server surfaces),
 * and the name unchanged when it is not qualified. The server part is at least one character and the tool part at least one.
 */
export function stripToolServerPrefix(name: string, prefix = 'mcp__', separator = '__'): string {
  if (!name.startsWith(prefix)) return name
  for (let at = name.indexOf(separator, prefix.length + 1); at !== -1; at = name.indexOf(separator, at + 1)) {
    if (at + separator.length < name.length) return name.slice(at + separator.length)
  }
  return name
}
