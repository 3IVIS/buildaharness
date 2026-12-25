// Plain-language names for the harness's nodes and 11 layers, and the "why / layers / sources / steps / plan" explanations of a finished turn: pure functions of
// data the turn already produced (structural input types), so the CLI prints the lines and the chat app shows the same lines in a panel.
import type { BatchBudgetTrace } from './tool-batch'
import { formatMemoryInjection, formatGoalGraphState, type MemoryInjectionView } from './session-formatters'
import type { GoalGraphView } from './goal-tree'

// Maps internal HarnessRuntime node identifiers (packages/harness/src/*.ts
// `nodeExecutionOrder.push(...)` call sites) to short human-readable status
// copy, so step-progress UI reads as prose instead of a debug log.
const NODE_DISPLAY_NAMES: Record<string, string> = {
  select_task: 'Selecting task',
  gather_evidence: 'Gathering evidence',
  apply_tool_reliability: 'Weighing tool reliability',
  generate_update_hypotheses: 'Generating hypotheses',
  detect_contradictions: 'Checking for contradictions',
  update_world_model_post_exec: 'Updating world model',
  update_diagnostics: 'Updating diagnostics',
  update_diagnostics_post_exec: 'Updating diagnostics',
  resolve_control_state: 'Resolving control state',
  resolve_control_state_b: 'Resolving control state',
  estimate_risk: 'Estimating risk',
  estimate_voi: 'Estimating value of information',
  action_gate: 'Checking action gate',
  execute: 'Executing',
  post_exec_gate: 'Checking post-execution gate',
  verify: 'Verifying result',
  update_task_graph: 'Updating task graph',
  update_task_state: 'Updating task state',
  context_compression: 'Compressing context',
  check_caller_updates: 'Checking for updates',
  rollback_replan: 'Rolling back and replanning',
  review_proposed_change: 'Reviewing proposed change',
  reviewer_pass: 'Running reviewer pass',
  reviewer_pass_2: 'Running second reviewer pass',
  output_validation: 'Validating output',
}

export function nodeDisplayName(node: string | undefined): string | undefined {
  if (!node) return undefined
  return NODE_DISPLAY_NAMES[node] ?? node
}

/**
 * The 11 harness layer slugs, in the fixed order the internal developer notes' architecture table lists them —
 * used by both the CLI's `/layers` and chat-ui's layer grid to render a stable 2-3 letter
 * code per layer (Phase 3.3 of the harness layer activation plan). Matches the `layer` field
 * on the `layer_activity` TraceEvent (see trace-events.ts) and HarnessRunOptions'
 * LayerActivityEvent (see @buildaharness/harness).
 */
export const LAYER_ORDER = [
  'world_model', 'evidence_reasoning', 'hypothesis', 'contradiction', 'diagnostics',
  'control_state', 'planning', 'execution', 'verification', 'recovery', 'reviewer_pass',
] as const

export type LayerSlug = (typeof LAYER_ORDER)[number]

export const LAYER_DISPLAY_NAME: Record<LayerSlug, string> = {
  world_model: 'World Model',
  evidence_reasoning: 'Evidence & Reasoning',
  hypothesis: 'Hypothesis',
  contradiction: 'Contradiction',
  diagnostics: 'Diagnostics',
  control_state: 'Control State',
  planning: 'Planning',
  execution: 'Execution',
  verification: 'Verification',
  recovery: 'Recovery',
  reviewer_pass: 'Reviewer Pass',
}

export const LAYER_SHORT_CODE: Record<LayerSlug, string> = {
  world_model: 'WM',
  evidence_reasoning: 'EV',
  hypothesis: 'HY',
  contradiction: 'CT',
  diagnostics: 'DG',
  control_state: 'CS',
  planning: 'PL',
  execution: 'EX',
  verification: 'VF',
  recovery: 'RC',
  reviewer_pass: 'RV',
}

/** What a layer that fired did, as `/why` says it: everyday words, never the harness's own names or values (`/layers` shows those). */
const PLAIN_LAYER: Record<LayerSlug, string> = {
  world_model: 'Kept track of what I know so far',
  evidence_reasoning: 'Weighed what I found',
  hypothesis: 'Considered other explanations',
  contradiction: 'Looked for things that contradict each other',
  diagnostics: 'Watched how the work was going',
  control_state: 'Decided how careful to be',
  planning: 'Chose what to do next',
  execution: 'Did the step',
  verification: 'Checked the result',
  recovery: 'Ran into a problem and tried another way',
  reviewer_pass: 'Read the answer over a second time',
}

/**
 * Collapses the harness's ~25 individual node ids down to the 11 layers from the internal developer notes'
 * architecture table — `context_compression`, `check_caller_updates`, `update_task_state`, and
 * `output_validation` are loop scaffolding, not one of the 11, and deliberately map to nothing.
 */
const NODE_TO_LAYER: Record<string, LayerSlug> = {
  update_world_model_post_exec: 'world_model',
  gather_evidence: 'evidence_reasoning',
  apply_tool_reliability: 'evidence_reasoning',
  generate_update_hypotheses: 'hypothesis',
  detect_contradictions: 'contradiction',
  update_diagnostics: 'diagnostics',
  update_diagnostics_post_exec: 'diagnostics',
  resolve_control_state: 'control_state',
  resolve_control_state_b: 'control_state',
  update_task_graph: 'planning',
  select_task: 'planning',
  estimate_risk: 'execution',
  estimate_voi: 'execution',
  review_proposed_change: 'execution',
  action_gate: 'execution',
  execute: 'execution',
  verify: 'verification',
  post_exec_gate: 'verification',
  rollback_replan: 'recovery',
  reviewer_pass: 'reviewer_pass',
  reviewer_pass_2: 'reviewer_pass',
}

export function nodeToLayer(node: string | undefined): LayerSlug | undefined {
  if (!node) return undefined
  return NODE_TO_LAYER[node]
}

/** One layer's report for a turn (the harness's `LayerActivityEvent` satisfies it). */
export interface LayerActivityLike {
  layer: LayerSlug
  fired: boolean
  reason: string
  decision?: string
  trigger?: string
}

export interface WhyChainItem {
  layer: LayerSlug
  reason: string
}

/**
 * Collapses a turn's raw layerActivity (one event per layer per main-loop iteration — see
 * harness-runtime.ts's onLayerActivity doc comment) down to just the layers that fired, in the
 * order they fired, merging consecutive re-fires of the same layer (back-to-back loop
 * iterations) into a single link. Used by run-explain.ts, which both the CLI's `/why` and chat-ui's `/why` print, so both
 * surfaces summarize a turn identically instead of drifting apart.
 */
export function buildWhyChain(layerActivity: LayerActivityLike[]): WhyChainItem[] {
  const chain: WhyChainItem[] = []
  for (const event of layerActivity) {
    // AL8b: a layer the policy decided (non-static trigger) is shown with its decision + trigger —
    // fired (escalated) or skipped-with-reason. Routine, static layers stay quiet.
    const note = event.trigger !== undefined && event.trigger !== 'static' ? `${event.decision ?? 'decided'}: ${event.trigger}` : undefined
    if (!event.fired && note === undefined) continue
    if (chain.at(-1)?.layer === event.layer) continue
    chain.push({ layer: event.layer, reason: note ? `${event.reason} [${note}]` : event.reason })
  }
  return chain
}

/**
 * The one place that explains a finished turn ("why", "layers", "sources", "steps", "plan").
 * The CLI prints these lines and chat-ui shows the same lines in a panel, so what the user is told
 * about a turn cannot drift between surfaces. Everything here is a pure function of data the turn
 * already produced — no I/O, no UI.
 */

/** What the explanations read of a turn's trace (an app's `AssistantTrace` satisfies it). */
export interface TraceLike {
  verificationHealth: { strength: number; feasibility: number }
  layerActivity: LayerActivityLike[]
  batchBudget?: BatchBudgetTrace
}

/** What the explanations read of an answer claim (an app's `AnswerClaim` satisfies it). */
export interface AnswerClaimLike {
  verification_status: 'verified' | 'unverified_attempted' | 'contradicted' | 'no_evidence'
  grounding_note?: string
}

export interface SourceLike {
  tool: 'read_file' | 'list_directory' | 'web_search' | 'fetch_url'
  path: string
}

export interface TurnToolStepLike {
  tool: string
  input: Record<string, unknown>
  summary: string
  deniedReason?: string
}

export interface PlanStatusLike {
  templateName: string | null
  successCriteria: string
  completionPct: number
  tasks: { id: string; description: string; status: string; note?: string }[]
}

/** What an app supplies: its own tool-step wording and its own reliability rule for the answer's evidence. */
export interface TurnExplainPorts<C extends AnswerClaimLike = AnswerClaimLike> {
  /** One line for a settled (finished, not denied) tool step. */
  summarizeSettledToolStep(tool: string, input: Record<string, unknown>): string
  /** Extra lines under the answer's confidence, for evidence the app judged less reliable. */
  lowerConfidenceSourceLines(claim: C): string[]
  /** True when the run behind this trace ended without an answer. */
  gaveUp?(trace: TraceLike): boolean
}

/** What a surface remembers about the last turn. All fields are optional: a staged, declined or fast-path turn has no trace. */
export interface TurnExplainInput<C extends AnswerClaimLike = AnswerClaimLike> {
  trace?: TraceLike
  /** True when the turn skipped the harness entirely (a self-contained trivial question). */
  harnessSkipped?: boolean
  /** Why there is no trace, when the surface knows a more specific reason than the generic one. */
  noTraceReason?: string
  answerClaim?: C
  memoryInjection?: MemoryInjectionView
  sources?: SourceLike[]
  toolSteps?: TurnToolStepLike[]
  planStatus?: PlanStatusLike
  /** The session's goal threads. When there is no drafted plan but threads have tasks, /plan says the request was worked as tracked goal tasks instead of "No active plan". */
  goalGraph?: GoalGraphView
}

export const FAST_PATH_REASON =
  'No harness trace — the last turn was a simple, self-contained question answered directly without activating the harness (fast path).'
export const GENERIC_NO_TRACE_REASON = 'No harness trace for the last turn (nothing to explain yet, or it took the fast path).'
export const NO_SOURCES_TEXT = 'No sources for the last turn (it used no file/web tool calls).'
export const NO_STEPS_TEXT = 'No tool steps for the last turn.'
export const NO_PLAN_TEXT = 'No active plan for this session.'
export const NO_DRAFTED_PLAN_BUT_GOAL_TASKS_TEXT = 'No drafted plan for this session. The request was worked as tracked goal tasks (/goals):'

/** Slash commands that open the explanations. Shared so the CLI's dispatch table and chat-ui's composer recognise the same words. */
export const EXPLAIN_COMMANDS = ['/why', '/layers', '/sources', '/steps', '/plan'] as const
export type ExplainCommand = (typeof EXPLAIN_COMMANDS)[number]

// Buckets the harness's 0–1 verification scores into plain language rather than surfacing raw floats — this is a confidence readout, not a debug metric.
export function verificationHealthLabel({ strength, feasibility }: TraceLike['verificationHealth']): string {
  const confidence = Math.min(strength, feasibility)
  if (confidence >= 0.7) return 'High confidence'
  if (confidence >= 0.4) return 'Reasonably confident'
  return 'Worth double-checking'
}

export const GAVE_UP_TEXT = 'I could not complete that request, so there is no answer to rate.'

/** The confidence line of `/why`: never "High confidence" above a line saying the reply could not be verified, or conflicts. */
function confidenceLine(health: TraceLike['verificationHealth'], claim: AnswerClaimLike | undefined): string {
  if (claim?.verification_status === 'contradicted') return 'Worth double-checking'
  const label = verificationHealthLabel(health)
  return claim?.verification_status === 'unverified_attempted' && label === 'High confidence' ? 'Reasonably confident' : label
}

/**
 * Turns AnswerClaim's mechanically-derived verification_status into the "this is true" vs "I found X
 * but couldn't independently verify it" text. One pure function so a future change can't silently
 * collapse the four branches back into one generic phrasing.
 */
export function answerClaimLabel(claim: AnswerClaimLike): string {
  switch (claim.verification_status) {
    case 'verified':
      return 'Checked against the source material I read — the reply matches it.'
    case 'unverified_attempted':
      if (claim.grounding_note) return `I found evidence for this, but the reply doesn't fully match it: ${claim.grounding_note}`
      return "I found evidence for this, but couldn't independently verify it."
    case 'contradicted':
      return 'This conflicts with something I already believe — worth double-checking.'
    case 'no_evidence':
      return 'This is my own reasoning, not backed by anything I looked up.'
  }
}

type BatchBudget = BatchBudgetTrace

/** One-line found / not found / truncated tally for a batch-research turn (absent on every other turn). */
export function batchBudgetSummaryLine(batchBudget: BatchBudget): string {
  const count = (status: BatchBudget['perItemOutcomes'][number]['status']): number => batchBudget.perItemOutcomes.filter((o) => o.status === status).length
  return (
    `Batch: ${batchBudget.itemCount} items — ${count('found')} found, ${count('not_found')} not found, ${count('truncated_while_productive')} truncated ` +
    `(${batchBudget.totalCallsUsed} calls used, projected ~${Math.ceil(batchBudget.projectedTotal)})`
  )
}

const BATCH_STATUS_ICON: Record<BatchBudget['perItemOutcomes'][number]['status'], string> = {
  found: '✓', not_found: '✗', truncated_while_productive: '~',
}

const PLAN_TASK_STATUS_ICON: Record<string, string> = {
  PENDING: '○', RUNNING: '▶', COMPLETE: '✓', FAILED: '✗', BLOCKED: '✗', HUMAN_REQUIRED: '~',
}

const SOURCE_TOOL_LABEL: Record<SourceLike['tool'], string> = {
  read_file: 'Read',
  list_directory: 'Listed',
  web_search: 'Searched',
  fetch_url: 'Fetched',
}

// web_search/fetch_url pull in untrusted external content (see trust-tagging.ts) — flagged so a reply's sources make clear which ones the assistant doesn't vouch for the same way it does its own workspace files.
const EXTERNAL_SOURCE_TOOLS: ReadonlySet<SourceLike['tool']> = new Set(['web_search', 'fetch_url'])

/** The trace to explain: a fast-path turn has none, even if a surface kept an empty placeholder. */
function effectiveTrace(input: TurnExplainInput): TraceLike | undefined {
  return input.harnessSkipped ? undefined : input.trace
}

function noTraceReason(input: TurnExplainInput): string {
  return input.noTraceReason ?? (input.harnessSkipped ? FAST_PATH_REASON : GENERIC_NO_TRACE_REASON)
}

/** The explainers bound to an app's own wording (`ports`): `/why`, `/layers`, `/sources`, `/steps`, `/plan`, and the dispatcher for a bare command. */
export function createTurnExplainer<C extends AnswerClaimLike = AnswerClaimLike>(ports: TurnExplainPorts<C>): {
  explainWhy(input: TurnExplainInput<C>): string[]
  explainLayers(input: TurnExplainInput<C>): string[]
  explainSources(input: TurnExplainInput<C>): string[]
  explainSteps(input: TurnExplainInput<C>): string[]
  explainPlan(input: TurnExplainInput<C>): string[]
  explainCommand(message: string, input: TurnExplainInput<C>): string[] | undefined
} {
  /** `/why` — confidence, whether the reply was checked against what was read, the layers that fired (in order), and what memory the prompt held. */
  function explainWhy(input: TurnExplainInput<C>): string[] {
    const memoryLine = formatMemoryInjection(input.memoryInjection)
    const trace = effectiveTrace(input)
    // With a stated reason and nothing about memory (a reply read back after a reload), "no turn has run" would contradict it.
    if (!trace) return input.noTraceReason && !input.memoryInjection ? [input.noTraceReason] : [noTraceReason(input), memoryLine]
    // A run that gave up has no answer, so there is nothing to be confident about or to check.
    const gaveUp = ports.gaveUp?.(trace) ?? false
    const lines = [gaveUp ? GAVE_UP_TEXT : confidenceLine(trace.verificationHealth, input.answerClaim)]
    if (input.answerClaim && !gaveUp) {
      lines.push(answerClaimLabel(input.answerClaim), ...ports.lowerConfidenceSourceLines(input.answerClaim))
    }
    // Only the layers that actually fired, each once and in the order they first fired — quiet otherwise, matching the "don't badge LOW risk" convention. /layers shows all 11.
    const chain = buildWhyChain(trace.layerActivity).filter((item, i, all) => all.findIndex((other) => other.layer === item.layer) === i)
    if (chain.length > 0) {
      lines.push('What I did:')
      for (const item of chain) lines.push(`  ${PLAIN_LAYER[item.layer]}`)
      lines.push('(/layers shows every layer, /sources shows what was read.)')
    }
    if (trace.batchBudget) lines.push(batchBudgetSummaryLine(trace.batchBudget))
    lines.push(memoryLine)
    return lines
  }

  /** `/layers` — every one of the 11 layers: fired or not, and why; plus the per-item batch breakdown on a batch turn. */
  function explainLayers(input: TurnExplainInput<C>): string[] {
    const trace = effectiveTrace(input)
    if (!trace) return [noTraceReason(input)]
    const byLayer = new Map(trace.layerActivity.map((e) => [e.layer, e]))
    const lines = LAYER_ORDER.map((layer) => {
      const e = byLayer.get(layer)
      return `[${e?.fired ? '✓' : '·'}] ${LAYER_DISPLAY_NAME[layer].padEnd(22)} ${e?.reason ?? 'not evaluated this turn'}`
    })
    if (trace.batchBudget) {
      lines.push('', batchBudgetSummaryLine(trace.batchBudget))
      for (const o of trace.batchBudget.perItemOutcomes) lines.push(`  [${BATCH_STATUS_ICON[o.status]}] ${o.item.padEnd(30)} ${o.status} (${o.callsUsed} calls)`)
    }
    return lines
  }

  /** `/sources` — the files and URLs the turn consulted, each once. */
  function explainSources(input: TurnExplainInput<C>): string[] {
    const unique = (input.sources ?? []).filter((s, i, all) => all.findIndex((o) => o.tool === s.tool && o.path === s.path) === i)
    if (unique.length === 0) return [NO_SOURCES_TEXT]
    return unique.map((s) => `- ${SOURCE_TOOL_LABEL[s.tool]} ${s.path}${EXTERNAL_SOURCE_TOOLS.has(s.tool) ? ' (external)' : ''}`)
  }

  /** `/steps` — the tool calls the turn made, in order. */
  function explainSteps(input: TurnExplainInput<C>): string[] {
    const steps = input.toolSteps ?? []
    if (steps.length === 0) return [NO_STEPS_TEXT]
    return steps.map((step, i) => `${i + 1}. ${step.deniedReason ? step.summary : ports.summarizeSettledToolStep(step.tool, step.input)}`)
  }

  /** `/plan` — the active plan's task checklist. */
  function explainPlan(input: TurnExplainInput<C>): string[] {
    const plan = input.planStatus
    if (!plan) {
      const withTasks = (input.goalGraph?.threads ?? []).filter((t) => t.tasks.total > 0)
      if (input.goalGraph && withTasks.length > 0) {
        return [NO_DRAFTED_PLAN_BUT_GOAL_TASKS_TEXT, ...formatGoalGraphState({ ...input.goalGraph, threads: withTasks }).split('\n')]
      }
      return [NO_PLAN_TEXT]
    }
    return [
      `Plan: ${plan.templateName ?? 'custom plan'} (${plan.completionPct.toFixed(1)}% complete)`,
      ...plan.tasks.flatMap((task) => [
        `  ${PLAN_TASK_STATUS_ICON[task.status] ?? '?'} [${task.status}] ${task.id} — ${task.description}`,
        ...(task.note ? [`      not accepted as done: ${task.note}`] : []),
      ]),
      `Success criteria: ${plan.successCriteria}`,
    ]
  }

  /** Dispatches a bare slash command to its explainer; undefined for anything else (including `/plan graph` and other arguments, which are not explanations). */
  function explainCommand(message: string, input: TurnExplainInput<C>): string[] | undefined {
    switch (message.trim()) {
      case '/why': return explainWhy(input)
      case '/layers': return explainLayers(input)
      case '/sources': return explainSources(input)
      case '/steps': return explainSteps(input)
      case '/plan': return explainPlan(input)
      default: return undefined
    }
  }
  return { explainWhy, explainLayers, explainSources, explainSteps, explainPlan, explainCommand }
}
