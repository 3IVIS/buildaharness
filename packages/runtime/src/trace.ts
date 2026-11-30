// One trace per node run: what it read (by reference), how it ended, which models it asked, tokens, time and cost.
// A trace holds no input, output, prompt, reply, event data or error message, so mail and file content cannot reach it.
// It stays where the surface's sink keeps it; nothing here sends it anywhere.
import type { ModelCallRecord } from './budget'
import { BudgetExceededError } from './budget'
import type { NodeEvent } from './node-host'
import { resolveValue } from './template'
import type { FlowState } from './state'

/** An input by reference: its name, where it came from, and its shape. Never the value. */
export interface InputRef {
  name: string
  /** The state reference the flow gave, e.g. `$.state.thread`. Absent for a direct call or a constant. */
  ref?: string
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null' | 'absent' | 'constant'
  /** Characters of a string, items of an array, keys of an object. */
  size?: number
}

/**
 * ok: it ran. fallback: it failed and its stated fallback was used. denied: approval was not given. budget / timeout: a
 * budget stopped it. aborted: the run was stopped. error: anything else.
 */
export type TraceVerdict = 'ok' | 'fallback' | 'denied' | 'budget' | 'timeout' | 'aborted' | 'error'

export interface NodeTrace {
  nodeId: string
  nodeType: string
  /** `id@version` of a registered node. */
  node?: string
  /** Above 0 inside a subgraph; the subgraph node's own trace already includes these calls, tokens and cost. */
  depth: number
  startedAt: number
  durationMs: number
  inputs: InputRef[]
  verdict: TraceVerdict
  /** Where a routing node sent the run. */
  route?: string
  /** Set when the node was run more than once and succeeded. */
  attempts?: number
  /** The kind of failure, without its message. */
  error?: { name: string; code?: string; status?: number }
  modelCalls: number
  /** The models asked, where known. */
  models: string[]
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  costUsd: number
}

export interface TraceSink {
  record(trace: NodeTrace): void
}

/** The latest traces of a run, in memory. */
export class TraceLog implements TraceSink {
  private traces: NodeTrace[] = []

  constructor(private readonly max = 500) {}

  record(trace: NodeTrace): void {
    this.traces.push(trace)
    if (this.traces.length > this.max) this.traces.splice(0, this.traces.length - this.max)
  }

  list(nodeId?: string): NodeTrace[] {
    return nodeId === undefined ? [...this.traces] : this.traces.filter((t) => t.nodeId === nodeId)
  }

  clear(): void {
    this.traces = []
  }
}

export function describeInput(name: string, value: unknown, ref?: string): InputRef {
  const out = (type: InputRef['type'], size?: number): InputRef => ({ name, ...(ref ? { ref } : {}), type, ...(size !== undefined ? { size } : {}) })
  if (value === undefined) return out('absent')
  if (value === null) return out('null')
  if (typeof value === 'string') return out('string', value.length)
  if (Array.isArray(value)) return out('array', value.length)
  if (typeof value === 'object') return out('object', Object.keys(value).length)
  return out(typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'absent')
}

const STATE_REF = /\$\.state\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*/g

/** What a flow node reads, from its input_map and the state references anywhere else in its definition. */
export function flowNodeInputs(node: Record<string, unknown>, state: FlowState): InputRef[] {
  const inputs: InputRef[] = []
  const map = node.input_map
  if (map !== null && typeof map === 'object') {
    for (const [name, expr] of Object.entries(map as Record<string, unknown>)) {
      if (typeof expr !== 'string') continue
      const isReference = expr.startsWith('$.') || state.get(expr) !== undefined
      // anything else is a constant written into the flow, which may itself be content
      inputs.push(isReference ? describeInput(name, resolveValue(expr, state), expr) : { name, type: 'constant' })
    }
  }
  const refs = new Set<string>()
  const scan = (value: unknown): void => {
    if (typeof value === 'string') for (const ref of value.match(STATE_REF) ?? []) refs.add(ref)
    else if (value !== null && typeof value === 'object') Object.values(value).forEach(scan)
  }
  for (const [key, value] of Object.entries(node)) {
    // output_map names what is written, not what is read
    if (key !== 'input_map' && key !== 'output_map') scan(value)
  }
  for (const ref of refs) inputs.push(describeInput(ref.slice('$.state.'.length), resolveValue(ref, state), ref))
  return inputs
}

export interface TraceHead {
  nodeId: string
  nodeType: string
  node?: string
  depth?: number
  inputs: InputRef[]
}

export interface TraceEnd {
  error?: unknown
  /** The run was stopped from outside. */
  aborted?: boolean
  route?: string
  attempts?: number
}

/** The error a node itself raised, under the wrappers the runtime puts around it. */
function underlying(error: unknown): { name: string; code?: string; status?: number } {
  let current = error as { name?: unknown; code?: unknown; cause?: unknown }
  while (current?.name === 'NodeExecutionError' && current.cause) current = current.cause as typeof current
  const status = (current?.cause as { status?: unknown } | undefined)?.status
  return {
    name: typeof current?.name === 'string' ? current.name : 'Error',
    ...(typeof current?.code === 'string' ? { code: current.code } : {}),
    ...(typeof status === 'number' ? { status } : {}),
  }
}

function verdictOf(end: TraceEnd, fellBack: boolean): TraceVerdict {
  if (end.error === undefined) return fellBack ? 'fallback' : 'ok'
  if (end.aborted) return 'aborted'
  if (end.error instanceof BudgetExceededError) return end.error.dimension === 'timeMs' ? 'timeout' : 'budget'
  const { name, code } = underlying(end.error)
  // a registered node's own limits and approval, as @buildaharness/nodes names them
  if (name === 'NodeError' && code === 'approval') return 'denied'
  if (name === 'NodeError' && (code === 'budget' || code === 'timeout')) return code
  return name === 'AbortedError' ? 'aborted' : 'error'
}

/** Collects one node run. Give `onCall` to the node's meter and `event` its events, then `finish` it. */
export function beginNodeTrace(head: TraceHead, clock: () => number = Date.now) {
  const calls: ModelCallRecord[] = []
  const startedAt = clock()
  let fellBack = false
  return {
    onCall: (record: ModelCallRecord): void => void calls.push(record),
    event(event: NodeEvent): void {
      // only the fact is kept: the event also carries the error's message
      if (event.type === 'trace' && (event.data as { fallback?: unknown } | null)?.fallback === true) fellBack = true
    },
    finish(sink: TraceSink, end: TraceEnd = {}): void {
      const sum = (of: (c: ModelCallRecord) => number | undefined) => calls.reduce((n, c) => n + (of(c) ?? 0), 0)
      const trace: NodeTrace = {
        nodeId: head.nodeId,
        nodeType: head.nodeType,
        ...(head.node ? { node: head.node } : {}),
        depth: head.depth ?? 0,
        startedAt,
        durationMs: clock() - startedAt,
        inputs: head.inputs,
        verdict: verdictOf(end, fellBack),
        ...(end.route !== undefined ? { route: end.route } : {}),
        ...(end.attempts !== undefined && end.attempts > 1 ? { attempts: end.attempts } : {}),
        ...(end.error !== undefined ? { error: underlying(end.error) } : {}),
        modelCalls: calls.length,
        models: [...new Set(calls.flatMap((c) => (c.model ? [c.model] : [])))],
        inputTokens: sum((c) => c.inputTokens),
        outputTokens: sum((c) => c.outputTokens),
        ...(calls.some((c) => c.cachedInputTokens !== undefined) ? { cachedInputTokens: sum((c) => c.cachedInputTokens) } : {}),
        costUsd: sum((c) => c.costUsd),
      }
      try {
        sink.record(trace)
      } catch (error) {
        // recording what happened must not change what happens
        console.warn('trace sink failed', error)
      }
    },
  }
}
