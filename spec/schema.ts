/**
 * Build A Harness flow spec v1.0.0 — Zod schema
 *
 * Runtime-agnostic workflow specification for LangGraph, CrewAI, Mastra,
 * and Microsoft Agent Framework adapters.
 *
 * v1.0.0 changes vs v0.2.0:
 *   - spec_version now accepts "0.2.0" or "1.0.0" (fully backwards-compatible)
 *   - New optional top-level field: harness_meta (harness_version, phase, enabled)
 *   - 12 new harness node type stubs added to the Node discriminated union
 *   - All changes additive and optional — existing v0.2.0 flows validate unchanged
 *
 * v0.2.0 changes vs v0.1.0:
 *   - 4 runtimes: adds CrewAI, renames SemanticKernel → MicrosoftAgentFramework
 *   - New top-level: agents[] (AgentDef registry)
 *   - New node types: AgentRoleNode, AgentDebateNode (discriminated union updated)
 *   - DirectEdge: new optional context_from field (CrewAI Task.context)
 *   - MemoryWriteNode: new optional tier field (CrewAI 4-tier memory)
 *   - FlowConfig: new process_type, manager_agent_ref, a2a_config fields
 *   - RuntimeHints: updated adapter enum + new compatible[] array
 *   - RuntimeSupportOverride: semantic_kernel → microsoft_agent_framework + crewai
 *
 * @version 1.0.0
 * @see https://spec.buildaharness.com/v1.0/flow
 */

import { z } from 'zod'
import { defineSchemas } from './define.js'

type Schemas = ReturnType<typeof defineSchemas>

// The shapes live in define.ts; these are the strict ones, the published contract.
export const {
  SpecVersion,
  FlowId,
  NodeId,
  NpmOrLocalRef,
  Position,
  AdapterName,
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
} = defineSchemas({ strict: true })

export type Position = z.infer<typeof Position>
export type AdapterName = z.infer<typeof AdapterName>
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
export type AnyNode = z.infer<typeof AnyNode>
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

// ---------------------------------------------------------------------------
// Parse helper
// ---------------------------------------------------------------------------

/**
 * Parse and validate a raw JSON object against the FlowSpec v0.2.0 schema.
 */
export function parseFlowSpec(raw: unknown): z.SafeParseReturnType<unknown, FlowSpec> {
  return FlowSpec.safeParse(raw)
}

/** Assert that a raw JSON object is a valid FlowSpec, throwing on failure. */
export function assertFlowSpec(raw: unknown): FlowSpec {
  return FlowSpec.parse(raw)
}

// ---------------------------------------------------------------------------
// Example: multi-agent research flow using agents[] + agent_role + agent_debate
// ---------------------------------------------------------------------------
//
// {
//   "spec_version": "0.2.0",
//   "id": "research-debate-flow",
//   "name": "Research + editorial review",
//   "agents": [
//     {
//       "id": "researcher",
//       "role": "Senior Researcher",
//       "backstory": "Expert in finding accurate, up-to-date information.",
//       "goal": "Research the given topic thoroughly.",
//       "tools": ["web-search"],
//       "memory_config": { "short_term": true, "long_term": true }
//     },
//     {
//       "id": "critic",
//       "role": "Critical Reviewer",
//       "backstory": "Sharp editor who identifies gaps and inaccuracies.",
//       "goal": "Ensure research quality and completeness."
//     },
//     {
//       "id": "editor",
//       "role": "Senior Editor",
//       "backstory": "Produces clear, well-structured final summaries.",
//       "goal": "Write the final approved summary."
//     }
//   ],
//   "nodes": [
//     { "id": "start", "type": "input",
//       "output_schema": { "type": "object",
//         "properties": { "topic": { "type": "string" } } } },
//     { "id": "research", "type": "agent_role",
//       "config": { "agent_ref": "researcher",
//         "task_description": "Research: {{topic}}",
//         "expected_output": "5 key findings with sources",
//         "output_field": "research_results" } },
//     { "id": "debate", "type": "agent_debate",
//       "config": { "agents": ["researcher", "critic", "editor"],
//         "max_rounds": 8,
//         "termination_condition": { "type": "expr",
//           "expr": "$.last_message contains 'APPROVED'" },
//         "speaker_selection": "round_robin",
//         "output_field": "final_summary" } },
//     { "id": "done", "type": "output" }
//   ],
//   "edges": [
//     { "type": "direct", "from": "start",    "to": "research" },
//     { "type": "direct", "from": "research", "to": "debate",
//       "context_from": ["research"] },
//     { "type": "direct", "from": "debate",   "to": "done" }
//   ],
//   "flow_config": {
//     "process_type": "consensual",
//     "a2a_config": {
//       "enabled": true,
//       "agent_name": "Research Assistant",
//       "capabilities": ["streaming"],
//       "authentication": "api_key",
//       "input_schema_ref": "start",
//       "output_schema_ref": "done"
//     }
//   }
// }
