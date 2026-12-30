import { z } from 'zod'
import { WorldModelSchema, BeliefDepGraphSchema } from './state/world-model.js'
import { CallerStateSchema } from './state/caller-state.js'
import { ControlStateSchema } from './state/control-state.js'
import { DiagnosticsSchema } from './state/diagnostics.js'
import { TaskGraphSchema } from './state/task-graph.js'
import { OutputContractSchema } from './state/output-contract.js'
import { EvidenceStoreSchema } from './state/evidence-store.js'
import { HypothesisSetSchema } from './state/hypothesis-set.js'
import { MemoryStateSchema } from './state/memory-state.js'
import { StrategyStateSchema } from './state/strategy-state.js'
import { FailureDiagnosticsSchema } from './state/failure-diagnostics.js'
import { MAX_QUESTIONS_PER_BATCH, MIN_OPTIONS_PER_QUESTION, MAX_OPTIONS_PER_QUESTION } from './nodes/escalate.js'

/**
 * The wire format of a stored harness run, as the web service's `/run/{job}/harness-state` and
 * `/run/{job}/escalation/respond` endpoints take and return it (item F of the Python to TypeScript plan).
 *
 * The state sections reuse the zod schemas of `./state/*.ts` unchanged, so the TypeScript source stays
 * the one definition. The sections the service adds around them (the escalation, the pending
 * clarification, the supervisor slots) are defined here. `spec/gen-harness-state.mts` turns this into
 * `adapter/harness_state_schema.json`, which the Python layer validates against.
 *
 * Top-level keys are snake_case on the wire (the stored column names); `HarnessRunState.toJSON()` uses
 * camelCase, so `WIRE_KEY_MAP` names the one-to-one mapping.
 */

export const AskQuestionOptionWireSchema = z.object({
  label: z.string(),
  description: z.string().optional(),
  preview: z.string().optional(),
  recommended: z.boolean().optional(),
})

export const AskQuestionWireSchema = z.object({
  id: z.string(),
  header: z.string().nullable().optional(),
  question: z.string(),
  options: z.array(AskQuestionOptionWireSchema).min(MIN_OPTIONS_PER_QUESTION).max(MAX_OPTIONS_PER_QUESTION).nullable().optional(),
  allowMultiple: z.boolean().optional(),
  allowFreeText: z.boolean().optional(),
})

/** One answer; `kind` fixes which fields may be present (a payload can never mix shapes). */
export const AskAnswerWireSchema = z.discriminatedUnion('kind', [
  z.object({ questionId: z.string(), kind: z.literal('selected'), selectedLabels: z.array(z.string()).min(1) }).strict(),
  z
    .object({
      questionId: z.string(),
      kind: z.literal('selected_with_edit'),
      selectedLabels: z.array(z.string()).min(1),
      editText: z.string().min(1),
    })
    .strict(),
  z.object({ questionId: z.string(), kind: z.literal('free_text'), freeText: z.string().min(1) }).strict(),
])

export const SurfaceBlockerWireSchema = z.object({
  reason: z.enum([
    'blocked_state',
    'cannot_make_progress',
    'budget_exhausted',
    'review_failure',
    'action_requires_compressed_state',
    'supervisor_question',
  ]),
  missing_info: z.array(z.string()),
  current_task_summary: z.string(),
  escalated_at: z.string(),
  question: z.string().nullable().optional(),
  options: z.array(z.string()).nullable().optional(),
  questions: z.array(AskQuestionWireSchema).max(MAX_QUESTIONS_PER_BATCH).nullable().optional(),
})

const looseRecord = z.record(z.string(), z.unknown())

export const HarnessStateWireSchema = z.object({
  world_model: WorldModelSchema,
  caller_state: CallerStateSchema,
  output_contract: OutputContractSchema,
  evidence_store: EvidenceStoreSchema,
  hypothesis_set: HypothesisSetSchema,
  belief_dep_graph: BeliefDepGraphSchema,
  diagnostics: DiagnosticsSchema,
  control_state: ControlStateSchema,
  task_graph: TaskGraphSchema,
  memory_state: MemoryStateSchema,
  strategy_state: StrategyStateSchema,
  failure_diagnostics: FailureDiagnosticsSchema,
  experience_store_ref: looseRecord,
  escalation_pending: z.boolean(),
  pending_escalation: SurfaceBlockerWireSchema.nullable(),
  pending_clarification: looseRecord.nullable(),
  process_concept_id: z.string().nullable(),
  pending_reviewer_verdict: looseRecord.nullable(),
  pending_supervisor_directive: looseRecord.nullable(),
  pending_investigation: looseRecord.nullable(),
  supervisor_ask_user_count: z.number().int(),
})

/** `HarnessRunState.toJSON()` key to wire key. `experienceStore` has no wire section (the wire carries only a presence marker). */
export const WIRE_KEY_MAP = {
  worldModel: 'world_model',
  callerState: 'caller_state',
  outputContract: 'output_contract',
  evidenceStore: 'evidence_store',
  hypothesisSet: 'hypothesis_set',
  beliefDepGraph: 'belief_dep_graph',
  diagnostics: 'diagnostics',
  controlState: 'control_state',
  taskGraph: 'task_graph',
  memoryState: 'memory_state',
  strategyState: 'strategy_state',
  failureDiagnostics: 'failure_diagnostics',
} as const

/** Convert a `HarnessRunState.toJSON()` document to the wire shape. */
export function toWireState(json: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [camel, snake] of Object.entries(WIRE_KEY_MAP)) {
    if (camel in json) out[snake] = json[camel]
  }
  return out
}
