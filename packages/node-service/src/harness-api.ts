// The harness canvas nodes over HTTP: /v1/harness/*. The contract is docs/node-service-harness-api.md.
import {
  CANVAS_NODE_TYPES,
  CanvasRunFormatError,
  canvasActionGate,
  completeStep,
  createCanvasRun,
  deserializeCanvasRun,
  getCurrentStep,
  isCanvasNodeType,
  listProcesses,
  loadProcess,
  ProcessConceptNotFoundError,
  ProcessValueError,
  runCanvasNode,
  serializeCanvasRun,
  type CanvasHalt,
  type CanvasNodeDeps,
  type CanvasRun,
  type ExperienceStore,
} from '@buildaharness/harness'
import { runStore } from './run-store'

/** What a model call carries besides the prompt: where it belongs, so that the proxy can attach it to the flow's trace. */
export interface ModelCallMeta {
  runId: string
  nodeType: string
  /** The flow's Langfuse trace, when the client sent one. */
  traceId?: string
  parentObservationId?: string
}

export const DEFAULT_MAX_FLOW_BYTES = 700_000
const RUN_ID = /^[A-Za-z0-9._:@-]{1,128}$/

export interface HarnessServiceOptions {
  /** One model call for `integration_mode: infer_beliefs`. Absent: no beliefs are inferred (Python's failure path). */
  complete?: (prompt: string, model: string, meta?: ModelCallMeta) => Promise<string>
  /** Whether a tool is installed, for the tool manifest. Absent: none is found. */
  probeTool?: CanvasNodeDeps['probeTool']
  /** Told once per warning, besides the `warnings` of the reply. */
  warn?: (message: string) => void
  /** The experience store runs with `experience_store: 'shared'` have attached. Absent: a run that asks for it is refused. */
  experienceStore?: ExperienceStore
  /** Present with a store that has a promotion boundary (the Postgres one): `experience/refresh` and `experience/promote`. Absent: those routes answer 404. */
  experienceAdmin?: ExperienceAdmin
  /** Bytes a request's flow slice and a reply's `flow_state_update` may hold. Default 700000. */
  maxFlowBytes?: number
  /** Runs kept besides the checkpointed ones. Default 1000. */
  maxRuns?: number
  /** Runs held in memory between calls. Default 64; 0 reads the file on every call. */
  cacheRuns?: number
  /** One line per harness node call: run id, node type, outcome, duration, model used or none (JSON text). Absent: no line. */
  log?: (line: string) => void
}

/** What an operator can do to a store whose writes are candidates until promoted (see experience-pg.ts). */
export interface ExperienceAdmin {
  /** Reads the promoted rows again (another process may have promoted some). */
  refresh(): Promise<boolean>
  /** Python's `query_by_type`: promoted entries of one type, optionally of one task class, newest first, at most `limit` (default 10). Read from the database, not the cache. */
  query(request: { entry_type: string; task_class?: string; limit?: number }): Promise<Record<string, unknown>[]>
  /** Promotes pending entries (all, or of one type) and/or pending strategy weights (all, or those a minimum-sample bar passes), then refreshes. */
  promote(request: { entries?: boolean; entry_type?: string; weights?: 'all' | 'pipeline' | 'none'; min_sample_size?: number; min_success_rate?: number }): Promise<Record<string, unknown>>
}

export interface Reply {
  status: number
  body: Record<string, unknown>
}

const failure = (status: number, code: string, message: string): Reply => ({ status, body: { status: 'error', code, message } })
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isRunId = (v: unknown): v is string => typeof v === 'string' && RUN_ID.test(v)
const unknownFields = (body: Record<string, unknown>, allowed: string[]): string | undefined => {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k))
  return extra.length ? `unknown field(s): ${extra.join(', ')}` : undefined
}
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? 'null')

export function createHarnessApi(dataDirRuns: string, options: HarnessServiceOptions = {}, protocol = 1) {
  const { maxFlowBytes = DEFAULT_MAX_FLOW_BYTES, experienceStore: sharedStore } = options
  const runs = runStore({ dir: dataDirRuns, sharedStore, maxRuns: options.maxRuns, cacheRuns: options.cacheRuns })
  // one call on a run at a time (parallel branches of a flow share a run); calls on different runs go side by side
  const queues = new Map<string, Promise<unknown>>()
  function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (queues.get(id) ?? Promise.resolve()).then(work, work)
    const tail = next.then(() => {}, () => {})
    queues.set(id, tail)
    void tail.then(() => {
      if (queues.get(id) === tail) queues.delete(id)
    })
    return next
  }

  /** The run, made if it is not there. A failed call must `runs.discard` it again. */
  async function runFor(id: string, create: { experience_store?: unknown; checkpointed?: unknown }): Promise<{ run: CanvasRun; created: boolean } | Reply> {
    const found = await runs.get(id)
    if (found) return { run: found, created: false }
    const run = createCanvasRun(id)
    if (create.experience_store === 'shared') {
      if (!sharedStore) return failure(400, 'no_experience_store', 'this service has no shared experience store')
      run.attachedExperienceStore = sharedStore
      // Python read the database at warm start; the store reads a cache, so a new run starts from what is promoted now
      await options.experienceAdmin?.refresh()
    }
    await runs.save(run, create.checkpointed === true)
    return { run, created: true }
  }

  const CREATE_FIELDS = ['experience_store', 'checkpointed']
  const validCreate = (o: Record<string, unknown>): string | undefined =>
    (o['experience_store'] !== undefined && o['experience_store'] !== 'none' && o['experience_store'] !== 'shared'
      ? 'experience_store must be "none" or "shared"'
      : undefined) ?? (o['checkpointed'] !== undefined && typeof o['checkpointed'] !== 'boolean' ? 'checkpointed must be a boolean' : undefined)

  async function createRun(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol', 'run_id', 'run', 'replace', ...CREATE_FIELDS])
    if (bad) return failure(400, 'bad_request', bad)
    if (!isRunId(body['run_id'])) return failure(400, 'bad_request', 'run_id must be 1 to 128 characters of letters, digits and . _ : @ -')
    const bc = validCreate(body)
    if (bc) return failure(400, 'bad_request', bc)
    const id = body['run_id']
    return inTurn(id, async () => {
      const existing = await runs.get(id)
      if (body['run'] !== undefined) {
        if (existing && body['replace'] !== true) return failure(409, 'run_exists', `run ${id} exists; pass replace: true to overwrite it`)
        let imported: CanvasRun
        try {
          const given = body['run']
          if (!isObject(given) || given['run_id'] !== id) return failure(400, 'bad_state', 'run.run_id must equal run_id')
          imported = deserializeCanvasRun(given, { sharedStore })
        } catch (error) {
          if (error instanceof CanvasRunFormatError) return failure(400, 'bad_state', error.message)
          throw error
        }
        await runs.save(imported, body['checkpointed'] === true ? true : undefined)
        return { status: 200, body: { status: 'ok', run_id: id, created: !existing } }
      }
      if (existing) return { status: 200, body: { status: 'ok', run_id: id, created: false } }
      const made = await runFor(id, body)
      if ('status' in made && 'body' in made) return made
      return { status: 200, body: { status: 'ok', run_id: id, created: true } }
    })
  }

  async function getRun(id: string): Promise<Reply> {
    if (!isRunId(id)) return failure(400, 'bad_request', 'not a run id')
    return inTurn(id, async () => {
      const run = await runs.get(id)
      if (!run) return failure(404, 'unknown_run', `there is no run ${id}`)
      return { status: 200, body: { status: 'ok', run: serializeCanvasRun(run, { sharedStore }), checkpointed: await runs.isCheckpointed(id) } }
    })
  }

  async function deleteRun(id: string): Promise<Reply> {
    if (!isRunId(id)) return failure(400, 'bad_request', 'not a run id')
    return inTurn(id, async () => ({ status: 200, body: { status: 'ok', run_id: id, deleted: await runs.delete(id) } }))
  }

  const haltBody = (halt: CanvasHalt) => ({ reason: halt.reason, missing_info: halt.missing_info, current_task_summary: halt.current_task_summary })

  async function runNode(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol', 'run_id', 'node_type', 'config', 'flow', 'input_key', 'appends_observations', 'model', 'gate_node_id', 'trace_id', 'parent_observation_id', ...CREATE_FIELDS])
    if (bad) return failure(400, 'bad_request', bad)
    const { run_id: id, node_type: type, config = {}, flow = {}, input_key = 'input', appends_observations = true, model = 'gpt-4o-mini', gate_node_id: gate } = body
    if (!isRunId(id)) return failure(400, 'bad_request', 'run_id must be 1 to 128 characters of letters, digits and . _ : @ -')
    if (typeof type !== 'string' || !isCanvasNodeType(type)) return failure(400, 'unknown_node_type', `node_type must be one of: ${CANVAS_NODE_TYPES.join(', ')}`)
    if (!isObject(config) || !isObject(flow)) return failure(400, 'bad_request', 'config and flow must be objects')
    if (typeof input_key !== 'string' || typeof appends_observations !== 'boolean' || typeof model !== 'string' || (gate !== undefined && typeof gate !== 'string')) {
      return failure(400, 'bad_request', 'input_key and model must be strings, appends_observations a boolean, gate_node_id a string')
    }
    const bc = validCreate(body)
    if (bc) return failure(400, 'bad_request', bc)
    for (const field of ['trace_id', 'parent_observation_id']) {
      if (body[field] !== undefined && !isRunId(body[field])) return failure(400, 'bad_request', `${field} must be 1 to 128 characters of letters, digits and . _ : @ -`)
    }
    const traceId = body['trace_id'] as string | undefined
    const parentObservationId = body['parent_observation_id'] as string | undefined
    const flowBytes = bytes(flow)
    if (flowBytes > maxFlowBytes) return failure(413, 'flow_too_large', `the flow slice holds ${flowBytes} bytes; at most ${maxFlowBytes}`)

    const started = Date.now()
    let modelUsed: string | null = null
    const reply = await inTurn(id, async () => {
      const made = await runFor(id, body)
      if ('status' in made && 'body' in made) return made
      const { run, created } = made
      try {
        if (gate !== undefined) {
          const halt = canvasActionGate(run, gate)
          if (halt) await runs.save(run)
          if (halt) return { status: 200, body: { status: 'ok', run_id: id, node_type: type, created, halt: haltBody(halt), flow_state_update: {}, locals: {}, warnings: [] } }
        }
        const warnings: string[] = []
        const result = await runCanvasNode(type, run, config, flow, {
          inputKey: input_key,
          appendsObservations: appends_observations,
          model,
          deps: {
            complete: options.complete
              ? (prompt: string, name: string) => {
                  modelUsed = name
                  return options.complete!(prompt, name, { runId: id, nodeType: type, traceId, parentObservationId })
                }
              : undefined,
            probeTool: options.probeTool ?? (() => false),
            warn: (m) => {
              warnings.push(m)
              options.warn?.(m)
            },
          },
        })
        const updateBytes = bytes(result.flowStateUpdate)
        if (updateBytes > maxFlowBytes) {
          runs.discard(id)
          return failure(413, 'update_too_large', `the flow state update holds ${updateBytes} bytes; at most ${maxFlowBytes}. The run is unchanged.`)
        }
        await runs.save(run)
        return {
          status: 200,
          body: { status: 'ok', run_id: id, node_type: type, created, halt: null, flow_state_update: result.flowStateUpdate, locals: result.locals, warnings, sizes: { flow_bytes: flowBytes, update_bytes: updateBytes } },
        }
      } catch (error) {
        // Python raised: the run goes back to what it was before the call
        runs.discard(id)
        return failure(422, 'node_failed', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
      }
    })
    if (options.log) {
      const outcome = reply.status !== 200 ? 'error' : (reply.body['halt'] ? 'halt' : 'ok')
      options.log(JSON.stringify({ event: 'harness_node', run_id: id, node_type: type, outcome, status: reply.status, duration_ms: Date.now() - started, model: modelUsed, trace_id: traceId ?? null }))
    }
    return reply
  }

  async function actionGate(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol', 'run_id', 'node_id', ...CREATE_FIELDS])
    if (bad) return failure(400, 'bad_request', bad)
    const { run_id: id, node_id: nodeId } = body
    if (!isRunId(id)) return failure(400, 'bad_request', 'run_id must be 1 to 128 characters of letters, digits and . _ : @ -')
    if (typeof nodeId !== 'string' || !nodeId || nodeId.length > 200) return failure(400, 'bad_request', 'node_id must be a string of 1 to 200 characters')
    const bc = validCreate(body)
    if (bc) return failure(400, 'bad_request', bc)
    return inTurn(id, async () => {
      const made = await runFor(id, body)
      if ('status' in made && 'body' in made) return made
      try {
        const halt = canvasActionGate(made.run, nodeId)
        // the gate re-resolves a stale control state on the run, so the run is saved
        await runs.save(made.run)
        return { status: 200, body: { status: 'ok', run_id: id, created: made.created, halt: halt ? haltBody(halt) : null } }
      } catch (error) {
        runs.discard(id)
        return failure(422, 'node_failed', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
      }
    })
  }

  const PROCESS_FUNCTIONS = ['list_processes', 'load_process', 'get_current_step', 'complete_step'] as const

  /** The process helpers of the Python harness (list_processes, load_process, get_current_step, complete_step) on a run's task graph. */
  async function processHelper(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol', 'run_id', 'function', 'concept_id', 'step_id', ...CREATE_FIELDS])
    if (bad) return failure(400, 'bad_request', bad)
    const fn = body['function']
    if (typeof fn !== 'string' || !(PROCESS_FUNCTIONS as readonly string[]).includes(fn)) return failure(400, 'unknown_function', `function must be one of: ${PROCESS_FUNCTIONS.join(', ')}`)
    if (fn === 'list_processes') return { status: 200, body: { status: 'ok', function: fn, result: listProcesses() } }
    const id = body['run_id']
    if (!isRunId(id)) return failure(400, 'bad_request', 'run_id must be 1 to 128 characters of letters, digits and . _ : @ -')
    const bc = validCreate(body)
    if (bc) return failure(400, 'bad_request', bc)
    const conceptId = body['concept_id']
    const stepId = body['step_id']
    if (fn === 'load_process' && typeof conceptId !== 'string') return failure(400, 'bad_request', 'load_process needs concept_id, a string')
    if (fn === 'complete_step' && typeof stepId !== 'string') return failure(400, 'bad_request', 'complete_step needs step_id, a string')
    return inTurn(id, async () => {
      const made = await runFor(id, body)
      if ('status' in made && 'body' in made) return made
      const { run, created } = made
      try {
        let result: unknown
        if (fn === 'load_process') result = loadProcess(conceptId as string, run.taskGraph)
        else if (fn === 'complete_step') result = completeStep(stepId as string, run.taskGraph)
        else result = getCurrentStep(run.taskGraph)
        if (fn !== 'get_current_step') await runs.save(run)
        return { status: 200, body: { status: 'ok', run_id: id, created, function: fn, result } }
      } catch (error) {
        runs.discard(id)
        // what Python raises: ProcessConceptNotFoundError (a KeyError) for an unknown concept, ValueError for a bad step
        if (error instanceof ProcessConceptNotFoundError) return failure(404, 'unknown_concept', error.message)
        if (error instanceof ProcessValueError) return failure(422, 'bad_step', error.message)
        return failure(422, 'node_failed', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
      }
    })
  }

  async function refreshExperience(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol'])
    if (bad) return failure(400, 'bad_request', bad)
    return { status: 200, body: { status: 'ok', refreshed: await options.experienceAdmin!.refresh() } }
  }

  async function queryExperience(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol', 'entry_type', 'task_class', 'limit'])
    if (bad) return failure(400, 'bad_request', bad)
    if (typeof body['entry_type'] !== 'string' || body['entry_type'] === '') return failure(400, 'bad_request', 'entry_type is required (a string)')
    if (body['task_class'] !== undefined && typeof body['task_class'] !== 'string') return failure(400, 'bad_request', 'task_class must be a string')
    const limit = body['limit']
    if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 1000)) return failure(400, 'bad_request', 'limit must be a whole number from 1 to 1000')
    const entries = await options.experienceAdmin!.query({
      entry_type: body['entry_type'],
      task_class: body['task_class'] as string | undefined,
      limit: limit as number | undefined,
    })
    return { status: 200, body: { status: 'ok', entries } }
  }

  async function promoteExperience(body: Record<string, unknown>): Promise<Reply> {
    const bad = unknownFields(body, ['protocol', 'entries', 'entry_type', 'weights', 'min_sample_size', 'min_success_rate'])
    if (bad) return failure(400, 'bad_request', bad)
    const weights = body['weights'] ?? 'none'
    if (weights !== 'all' && weights !== 'pipeline' && weights !== 'none') return failure(400, 'bad_request', 'weights must be "all", "pipeline" or "none"')
    if (body['entries'] !== undefined && typeof body['entries'] !== 'boolean') return failure(400, 'bad_request', 'entries must be a boolean')
    if (body['entry_type'] !== undefined && (typeof body['entry_type'] !== 'string' || body['entries'] !== true)) return failure(400, 'bad_request', 'entry_type is a string and needs entries: true')
    for (const k of ['min_sample_size', 'min_success_rate']) {
      if (body[k] !== undefined && (typeof body[k] !== 'number' || !Number.isFinite(body[k]) || (body[k] as number) < 0)) return failure(400, 'bad_request', `${k} must be a number of 0 or more`)
    }
    const result = await options.experienceAdmin!.promote({
      entries: body['entries'] as boolean | undefined,
      entry_type: body['entry_type'] as string | undefined,
      weights,
      min_sample_size: body['min_sample_size'] as number | undefined,
      min_success_rate: body['min_success_rate'] as number | undefined,
    })
    return { status: 200, body: { status: 'ok', ...result } }
  }

  /** `path` is the part after /v1/harness/. */
  async function handle(method: string, path: string, text: () => Promise<string | undefined>): Promise<Reply> {
    const runMatch = /^runs\/([^/]+)$/.exec(path)
    if (runMatch) {
      const id = decodeURIComponent(runMatch[1]!)
      if (method === 'GET') return getRun(id)
      if (method === 'DELETE') return deleteRun(id)
      return failure(405, 'method', 'GET or DELETE a run')
    }
    const post: Record<string, (body: Record<string, unknown>) => Promise<Reply>> = { runs: createRun, node: runNode, 'action-gate': actionGate, process: processHelper }
    if (options.experienceAdmin) {
      post['experience/refresh'] = refreshExperience
      post['experience/promote'] = promoteExperience
      post['experience/query'] = queryExperience
    }
    const handler = post[path]
    if (!handler) return failure(404, 'not_found', 'there is /v1/harness/runs, runs/<id>, node, action-gate and process (and experience/refresh, experience/promote and experience/query with a Postgres experience store)')
    if (method !== 'POST') return failure(405, 'method', 'POST here')
    const raw = await text()
    if (raw === undefined) return failure(413, 'too_large', 'the request is too large')
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return failure(400, 'bad_request', 'the body is not JSON')
    }
    if (!isObject(body)) return failure(400, 'bad_request', 'the body must be a JSON object')
    if (body['protocol'] !== protocol) return failure(400, 'protocol', `this service speaks protocol ${protocol}`)
    return handler(body)
  }

  return { handle, runs }
}
