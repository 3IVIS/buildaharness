import { yieldOfToolResult, type ToolYield } from '@buildaharness/runtime'

export type { ToolYield }

// The literal string web-tools.ts's own executor returns for a zero-result search
// (see web-tools.ts's executeWebTool, web_search branch) — an unambiguous automatic dead_end,
// not a heuristic guess.
const NO_RESULTS_LITERAL = 'No results found.'

/**
 * Run on every web tool result inside a batch sub-loop, with no model call. A dead end is only the search tool's own no-results literal;
 * anything else is 'productive' (calling a dead end productive costs one more call, the other way round would drop an item that could be found).
 */
export function classifyToolYield(toolName: 'web_search' | 'fetch_url', resultText: string): ToolYield {
  // .includes() inside the part, not equality: the result arrives after executeToolCall wrapped it (wrapUntrusted, rarely an injection warning).
  return yieldOfToolResult(toolName, resultText, {
    emptySearchLiteral: NO_RESULTS_LITERAL,
  })
}
