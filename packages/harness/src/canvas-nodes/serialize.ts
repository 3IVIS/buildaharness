// A CanvasRun as JSON and back, so a service can keep a run between calls and across restarts. The thirteen structures use
// their own toJSON/fromJSON (strategy state leniently: custom strategy names are legal); the four slots the generated code
// reaches by attribute are written beside them. An attached experience store is written in full ('inline'), as a pointer
// ('shared': the store the host holds for every run) or as 'unavailable'.
import { HarnessRunState, type HarnessRunStateData } from '../harness-run-state.js'
import { WorldModel, BeliefDepGraph } from '../state/world-model.js'
import { CallerState } from '../state/caller-state.js'
import { ControlState } from '../state/control-state.js'
import { Diagnostics } from '../state/diagnostics.js'
import { TaskGraph } from '../state/task-graph.js'
import { OutputContract } from '../state/output-contract.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { MemoryState } from '../state/memory-state.js'
import { StrategyState } from '../state/strategy-state.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import {
  InMemoryExperienceStore,
  UnavailableExperienceStore,
  type ExperienceStore,
  type ExperienceStoreData,
} from '../state/experience-store.js'
import type { ReviewerVerdict } from '../nodes/reviewer-pass.js'
import { CanvasRun, createCanvasRun, type CanvasToolManifest } from './canvas-nodes.js'

export const CANVAS_RUN_FORMAT = 1

export type SerializedExperienceStore = { kind: 'shared' } | { kind: 'unavailable' } | { kind: 'inline'; data: ExperienceStoreData }

export interface SerializedCanvasRun {
  format: typeof CANVAS_RUN_FORMAT
  run_id: string
  /** The 13 structures. On load every key is optional: a missing structure is a fresh one. */
  state: Partial<HarnessRunStateData>
  tool_manifest: CanvasToolManifest | null
  pending_reviewer_verdict: ReviewerVerdict | null
  process_concept_id: string | null
  experience_store: SerializedExperienceStore | null
}

export class CanvasRunFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanvasRunFormatError'
  }
}

export interface SerializeOptions {
  /** The store a host keeps for all runs; a run that has it attached is written as `{ kind: 'shared' }`. */
  sharedStore?: ExperienceStore
}

export interface DeserializeOptions {
  /** What `{ kind: 'shared' }` means. Without one, a run that names it is refused. */
  sharedStore?: ExperienceStore
}

export function serializeCanvasRun(run: CanvasRun, { sharedStore }: SerializeOptions = {}): SerializedCanvasRun {
  const attached = run.attachedExperienceStore
  let store: SerializedExperienceStore | null = null
  if (attached) {
    if (sharedStore && attached === sharedStore) store = { kind: 'shared' }
    else if (!attached.available) store = { kind: 'unavailable' }
    else store = { kind: 'inline', data: attached.toJSON() }
  }
  return {
    format: CANVAS_RUN_FORMAT,
    run_id: run.runId,
    state: HarnessRunState.prototype.toJSON.call(run) as HarnessRunStateData,
    tool_manifest: run.toolManifest,
    pending_reviewer_verdict: run.pendingReviewerVerdict,
    process_concept_id: run.processConceptId,
    experience_store: store,
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Throws `CanvasRunFormatError` on anything that is not a serialized run (including a structure that does not parse). */
export function deserializeCanvasRun(json: unknown, { sharedStore }: DeserializeOptions = {}): CanvasRun {
  if (!isObject(json)) throw new CanvasRunFormatError('a run must be a JSON object')
  if (json['format'] !== CANVAS_RUN_FORMAT) throw new CanvasRunFormatError(`run format must be ${CANVAS_RUN_FORMAT}`)
  const runId = json['run_id']
  if (typeof runId !== 'string') throw new CanvasRunFormatError('run_id must be a string')
  const state = json['state'] ?? {}
  if (!isObject(state)) throw new CanvasRunFormatError('state must be an object')
  const part = <T>(key: string, load: (v: never) => T): T | undefined => {
    if (state[key] === undefined || state[key] === null) return undefined
    try {
      return load(state[key] as never)
    } catch (error) {
      throw new CanvasRunFormatError(`state.${key} is not valid: ${error instanceof Error ? error.message.slice(0, 300) : String(error)}`)
    }
  }
  // a structure the state does not hold is the one a fresh run starts with
  const run = createCanvasRun(runId)
  run.worldModel = part('worldModel', (v) => WorldModel.fromJSON(v)) ?? run.worldModel
  run.callerState = part('callerState', (v) => CallerState.fromJSON(v)) ?? run.callerState
  run.controlState = part('controlState', (v) => ControlState.fromJSON(v)) ?? run.controlState
  run.diagnostics = part('diagnostics', (v) => Diagnostics.fromJSON(v)) ?? run.diagnostics
  run.taskGraph = part('taskGraph', (v) => TaskGraph.fromJSON(v)) ?? run.taskGraph
  run.outputContract = part('outputContract', (v) => OutputContract.fromJSON(v)) ?? run.outputContract
  run.evidenceStore = part('evidenceStore', (v) => EvidenceStore.fromJSON(v)) ?? run.evidenceStore
  run.hypothesisSet = part('hypothesisSet', (v) => HypothesisSet.fromJSON(v)) ?? run.hypothesisSet
  run.memoryState = part('memoryState', (v) => MemoryState.fromJSON(v)) ?? run.memoryState
  run.strategyState = part('strategyState', (v) => StrategyState.fromJSONLenient(v)) ?? run.strategyState
  run.failureDiagnostics = part('failureDiagnostics', (v) => FailureDiagnostics.fromJSON(v)) ?? run.failureDiagnostics
  run.experienceStore = part('experienceStore', (v) => InMemoryExperienceStore.fromJSON(v)) ?? run.experienceStore
  run.beliefDepGraph = part('beliefDepGraph', (v) => BeliefDepGraph.fromJSON(v)) ?? run.beliefDepGraph
  run.toolManifest = (json['tool_manifest'] as CanvasToolManifest | null | undefined) ?? null
  run.pendingReviewerVerdict = (json['pending_reviewer_verdict'] as ReviewerVerdict | null | undefined) ?? null
  const concept = json['process_concept_id']
  if (concept !== undefined && concept !== null && typeof concept !== 'string') throw new CanvasRunFormatError('process_concept_id must be a string or null')
  run.processConceptId = (concept as string | null | undefined) ?? null
  const store = json['experience_store']
  if (store !== undefined && store !== null) {
    if (!isObject(store)) throw new CanvasRunFormatError('experience_store must be an object or null')
    if (store['kind'] === 'unavailable') run.attachedExperienceStore = new UnavailableExperienceStore()
    else if (store['kind'] === 'inline') run.attachedExperienceStore = InMemoryExperienceStore.fromJSON(store['data'] as ExperienceStoreData)
    else if (store['kind'] === 'shared') {
      if (!sharedStore) throw new CanvasRunFormatError('this run names a shared experience store and none is configured')
      run.attachedExperienceStore = sharedStore
    } else throw new CanvasRunFormatError('experience_store.kind must be shared, inline or unavailable')
  }
  return run
}
