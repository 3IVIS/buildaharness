/**
 * Part: whether one web tool result was productive or a dead end, with no model call, so it stays cheap enough to run on every result of a
 * batch. The tool's own literal for an empty search is always a dead end (a substring, since the text may arrive wrapped); an app may pass a
 * check of its own for the rest (none is needed). Anything not clearly a dead end is productive: calling a dead end productive costs one more call,
 * the other way round would drop an item that could be found. The literal and the markers are the app's.
 */

export type ToolYield = 'productive' | 'dead_end'

export interface ToolYieldPorts {
  /** The literal an empty search returns. */
  emptySearchLiteral: string
  /** Whether the text reads as a dead end, when the app has a check of its own. */
  looksLikeDeadEnd?: (text: string) => boolean
}

export function yieldOfToolResult(toolName: string, resultText: string, ports: ToolYieldPorts): ToolYield {
  if (toolName === 'web_search' && resultText.includes(ports.emptySearchLiteral)) return 'dead_end'
  if (ports.looksLikeDeadEnd?.(resultText)) return 'dead_end'
  return 'productive'
}
