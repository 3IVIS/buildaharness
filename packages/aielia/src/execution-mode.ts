/**
 * The execution mode of a turn (FAST / TOOL / PLAN / CONSEQUENTIAL / RESEARCH), its guarantees and the pure classifier now live in the shared
 * `execution_mode` part of `@buildaharness/runtime`; this file keeps the names every import in this package uses.
 */
export { EXECUTION_MODE_GUARANTEES, classifyExecutionMode, classifyAndTraceExecutionMode } from '@buildaharness/runtime'
export type { ExecutionMode, ExecutionModeInput } from '@buildaharness/runtime'
