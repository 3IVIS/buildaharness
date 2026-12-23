import type { Node } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import type { ExecutorOutput } from './index'
import { resolveTemplate } from '../template'
import { FlowExecutionError, HITLTimeoutError } from '../errors'
import { untilStopped } from '../until-stopped'
import { FlowPausedError } from '../checkpoint'

export function validateResumePayload(payload: unknown, schema: object, nodeId: string): void {
  const s = schema as Record<string, unknown>
  if (s.required && Array.isArray(s.required)) {
    if (typeof payload !== 'object' || payload === null) {
      throw new FlowExecutionError({ nodeId, message: `HITL resume payload for node "${nodeId}" must be an object` })
    }
    const p = payload as Record<string, unknown>
    for (const field of s.required as string[]) {
      if (p[field] === undefined) {
        throw new FlowExecutionError({ nodeId, message: `HITL resume payload for node "${nodeId}" missing required field "${field}"` })
      }
    }
  }
}

export async function hitlBreakpointExecutor(node: Node, state: FlowState, context: ExecutionContext): Promise<ExecutorOutput> {
  if (node.type !== 'hitl_breakpoint') throw new Error(`hitlBreakpointExecutor called with node type "${node.type}"`)

  context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  const start = Date.now()
  // inside a subgraph the pause is known by its path
  const path = `${context.run?.prefix ?? ''}${node.id}`

  // A resumed run counts the timeout from when the breakpoint was first reached, so a restart does not extend it.
  const reached = context.run?.frame.at?.since ?? start
  const remainingMs = node.timeout_seconds ? node.timeout_seconds * 1000 - (start - reached) : undefined
  if (remainingMs !== undefined && remainingMs <= 0) {
    if ((node.on_timeout ?? 'raise') !== 'skip') throw new HITLTimeoutError({ nodeId: node.id, timeoutSeconds: node.timeout_seconds! })
    context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: 0 })
    return { stateUpdate: {} }
  }

  const resolvedPrompt = node.prompt ? resolveTemplate(node.prompt, state) : ''
  const resumeSchema = (node.resume_schema ?? {}) as object

  const answer = context.run?.frame.answer
  if (answer || context.breakpoints === 'suspend') {
    if (context.run) delete context.run.frame.answer
    if (!answer) {
      context.eventBus.emit({ type: 'flow:paused', nodeId: path, prompt: resolvedPrompt, resumeSchema })
      throw new FlowPausedError([{ path, prompt: resolvedPrompt, resumeSchema }])
    }
    validateResumePayload(answer.payload, resumeSchema, path)
    const update: Record<string, unknown> = {}
    if (node.output_key && answer.payload !== null && answer.payload !== undefined) update[node.output_key] = answer.payload
    context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })
    return { stateUpdate: update }
  }

  let resolveWithPayload!: (payload: unknown) => void
  const resumePromise = new Promise<unknown>((resolve) => { resolveWithPayload = resolve })

  // Store validator+resolver — validation happens before resolution (so invalid payload doesn't resolve)
  context.hitlResolvers.set(path, (payload: unknown) => {
    validateResumePayload(payload, resumeSchema, path)
    resolveWithPayload(payload)
  })

  // Persist HITL state BEFORE emitting pause event (invariant: persist first)
  await context.hitlPersistStore.set(`${path}:state`, { nodeId: path, prompt: resolvedPrompt, timestamp: Date.now() }, 'upsert')

  context.eventBus.emit({ type: 'flow:paused', nodeId: path, prompt: resolvedPrompt, resumeSchema })

  let payload: unknown
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    if (remainingMs !== undefined) {
      const onTimeout = node.on_timeout ?? 'raise'

      const timeoutPromise = new Promise<null>((resolve, reject) =>
        timer = setTimeout(() => {
          if (onTimeout === 'skip') resolve(null)
          else reject(new HITLTimeoutError({ nodeId: node.id, timeoutSeconds: node.timeout_seconds! }))
        }, remainingMs)
      )

      payload = await untilStopped(Promise.race([resumePromise, timeoutPromise]), context.signal, path)
    } else {
      payload = await untilStopped(resumePromise, context.signal, path)
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    context.hitlResolvers.delete(path)
    await context.hitlPersistStore.delete(`${path}:state`)
  }

  const stateUpdate: Record<string, unknown> = {}
  if (node.output_key && payload !== null && payload !== undefined) {
    stateUpdate[node.output_key] = payload
  }

  context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })

  return { stateUpdate }
}
