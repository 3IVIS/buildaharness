/**
 * The FlowSpec shapes as an editor holds them: no cross-field rules, so a half-built flow parses (see define.ts for
 * exactly how this differs from the published contract in schema.ts). The canvas apps and the client runtime use this.
 */
import { z } from 'zod'
import { defineSchemas } from './define.js'

type Schemas = ReturnType<typeof defineSchemas>

export type { SupportLevel, NodeType, HarnessNodeType, AnyNodeType } from './editor-types.js'
export { NODE_SUPPORT_MATRIX } from './support-matrix.js'

const s = defineSchemas({ strict: false })

export const {
  AdapterName,
  SpecVersion,
  FlowId,
  NodeId,
  NpmOrLocalRef,
  Position,
  RuntimeHints,
  ReducerStrategy,
  StateField,
  StateSchema,
  RuntimeSupportOverride,
  OutputValidator,
  RetryConfig,
  FailBranch,
  StructuredOutput,
  Condition,
  InputMapping,
  OutputMapping,
  ModelParams,
  InputNode,
  OutputNode,
  PromptRef,
  LlmCallNode,
  ToolInvokeNode,
  ConditionNode,
  ParallelForkNode,
  ParallelJoinNode,
  HitlBreakpointNode,
  MemoryReadNode,
  MemoryWriteNode,
  SubgraphNode,
  TransformNode,
  RegisteredNode,
  MapNodes,
  MemoryConfig,
  AgentDef,
  AgentRoleNodeConfig,
  AgentRoleNode,
  AgentDebateNodeConfig,
  AgentDebateNode,
  WorldModelNode,
  HypothesisSetNode,
  GatherEvidenceNode,
  ApplyToolReliabilityNode,
  UpdateWorldModelNode,
  ControlStateNode,
  TaskGraphNode,
  VerificationGateNode,
  RecoveryNode,
  EvidenceStoreNode,
  ExperienceStoreNode,
  ReviewerPassNode,
  ProcessConceptNode,
  Node,
  HarnessNode,
  AnyNode,
  DirectEdge,
  ConditionalEdge,
  Edge,
  ToolDef,
  MemoryStoreDef,
  ModelDefaults,
  CheckpointConfig,
  StreamingConfig,
  TelemetryConfig,
  A2ASkill,
  A2AConfig,
  FlowConfig,
  HarnessMeta,
  FlowSpec,
} = s

export type Position = z.infer<typeof Position>
export type RuntimeHints = z.infer<typeof RuntimeHints>
export type StateField = z.infer<typeof StateField>
export type StateSchema = z.infer<typeof StateSchema>
export type RuntimeSupportOverride = z.infer<typeof RuntimeSupportOverride>
export type OutputValidator = z.infer<typeof OutputValidator>
export type RetryConfig = z.infer<typeof RetryConfig>
export type FailBranch = z.infer<typeof FailBranch>
export type StructuredOutput = z.infer<typeof StructuredOutput>
export type Condition = z.infer<typeof Condition>
export type ModelParams = z.infer<typeof ModelParams>
export type InputNode = z.infer<typeof InputNode>
export type OutputNode = z.infer<typeof OutputNode>
export type PromptRef = z.infer<typeof PromptRef>
export type LlmCallNode = z.infer<typeof LlmCallNode>
export type ToolInvokeNode = z.infer<typeof ToolInvokeNode>
export type ConditionNode = z.infer<typeof ConditionNode>
export type ParallelForkNode = z.infer<typeof ParallelForkNode>
export type ParallelJoinNode = z.infer<typeof ParallelJoinNode>
export type HitlBreakpointNode = z.infer<typeof HitlBreakpointNode>
export type MemoryReadNode = z.infer<typeof MemoryReadNode>
export type MemoryWriteNode = z.infer<typeof MemoryWriteNode>
export type SubgraphNode = z.infer<typeof SubgraphNode>
export type TransformNode = z.infer<typeof TransformNode>
export type RegisteredNode = z.infer<typeof RegisteredNode>
export type MapNodes = z.infer<typeof MapNodes>
export type MemoryConfig = z.infer<typeof MemoryConfig>
export type AgentDef = z.infer<typeof AgentDef>
export type AgentRoleNode = z.infer<typeof AgentRoleNode>
export type AgentDebateNode = z.infer<typeof AgentDebateNode>
export type WorldModelNode = z.infer<typeof WorldModelNode>
export type HypothesisSetNode = z.infer<typeof HypothesisSetNode>
export type GatherEvidenceNode = z.infer<typeof GatherEvidenceNode>
export type ApplyToolReliabilityNode = z.infer<typeof ApplyToolReliabilityNode>
export type UpdateWorldModelNode = z.infer<typeof UpdateWorldModelNode>
export type ControlStateNode = z.infer<typeof ControlStateNode>
export type TaskGraphNode = z.infer<typeof TaskGraphNode>
export type VerificationGateNode = z.infer<typeof VerificationGateNode>
export type RecoveryNode = z.infer<typeof RecoveryNode>
export type EvidenceStoreNode = z.infer<typeof EvidenceStoreNode>
export type ExperienceStoreNode = z.infer<typeof ExperienceStoreNode>
export type ReviewerPassNode = z.infer<typeof ReviewerPassNode>
export type ProcessConceptNode = z.infer<typeof ProcessConceptNode>
export type WorldModelNodeConfig = z.infer<Schemas['WorldModelNodeConfig']>
export type HypothesisSetNodeConfig = z.infer<Schemas['HypothesisSetNodeConfig']>
export type ControlStateNodeConfig = z.infer<Schemas['ControlStateNodeConfig']>
export type TaskGraphNodeConfig = z.infer<Schemas['TaskGraphNodeConfig']>
export type VerificationGateNodeConfig = z.infer<Schemas['VerificationGateNodeConfig']>
export type RecoveryNodeConfig = z.infer<Schemas['RecoveryNodeConfig']>
export type EvidenceStoreNodeConfig = z.infer<Schemas['EvidenceStoreNodeConfig']>
export type ExperienceStoreNodeConfig = z.infer<Schemas['ExperienceStoreNodeConfig']>
export type ReviewerPassNodeConfig = z.infer<Schemas['ReviewerPassNodeConfig']>
export type ProcessConceptNodeConfig = z.infer<Schemas['ProcessConceptNodeConfig']>
export type Node = z.infer<typeof Node>
export type HarnessNode = z.infer<typeof HarnessNode>
export type DirectEdge = z.infer<typeof DirectEdge>
export type ConditionalEdge = z.infer<typeof ConditionalEdge>
export type Edge = z.infer<typeof Edge>
export type ToolDef = z.infer<typeof ToolDef>
export type MemoryStoreDef = z.infer<typeof MemoryStoreDef>
export type ModelDefaults = z.infer<typeof ModelDefaults>
export type CheckpointConfig = z.infer<typeof CheckpointConfig>
export type StreamingConfig = z.infer<typeof StreamingConfig>
export type TelemetryConfig = z.infer<typeof TelemetryConfig>
export type A2AConfig = z.infer<typeof A2AConfig>
export type FlowConfig = z.infer<typeof FlowConfig>
export type HarnessMeta = z.infer<typeof HarnessMeta>
export type FlowSpec = z.infer<typeof FlowSpec>
export type AnyNode = z.infer<typeof AnyNode>
export const CURRENT_SPEC_VERSION = '1.0.0' as const

export type AdapterName = z.infer<typeof AdapterName>

export const ADAPTER_LABELS: Record<AdapterName, string> = {
  langgraph: 'LG',
  crewai: 'CR',
  mastra: 'MA',
  microsoft_agent_framework: 'MS',
}

export function parseFlowSpec(raw: unknown) {
  return FlowSpec.safeParse(raw)
}

export function assertFlowSpec(raw: unknown): z.infer<typeof FlowSpec> {
  return FlowSpec.parse(raw)
}

/** Fills in a missing spec_version before parsing. */
export function parseFlowSpecLenient(raw: unknown): ReturnType<typeof FlowSpec.safeParse> {
  if (raw !== null && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (!obj['spec_version']) obj['spec_version'] = CURRENT_SPEC_VERSION
  }
  return FlowSpec.safeParse(raw)
}

// ---------------------------------------------------------------------------
// The v0.2 flow, without harness nodes: what @buildaharness/canvas and @buildaharness/runtime hold
// ---------------------------------------------------------------------------

export const CoreFlowSpec = s.FlowSpec.omit({ harness_meta: true }).extend({ nodes: z.array(s.Node).min(1) })
export type CoreFlowSpec = z.infer<typeof CoreFlowSpec>

export function parseCoreFlowSpec(raw: unknown) {
  return CoreFlowSpec.safeParse(raw)
}

// Permissive parser for loading flows that may contain harness nodes, so execution engines can read a spec with
// harness_meta enabled.
const RuntimeNodeStub = z.object({ id: s.NodeId, type: z.string() }).passthrough()
const RuntimeNodeSchema = z.union([s.Node, RuntimeNodeStub])
export type RuntimeNode = z.infer<typeof RuntimeNodeSchema>

export const RuntimeFlowSpec = CoreFlowSpec.extend({
  nodes: z.array(RuntimeNodeSchema).min(1),
  harness_meta: z.record(z.string(), z.unknown()).optional(),
})
export type RuntimeFlowSpec = z.infer<typeof RuntimeFlowSpec>

export function assertRuntimeFlowSpec(raw: unknown): RuntimeFlowSpec {
  return RuntimeFlowSpec.parse(raw)
}
