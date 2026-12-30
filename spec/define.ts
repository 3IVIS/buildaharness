/**
 * The one definition of the FlowSpec shapes. Every schema in the repo is built from this function.
 *
 *   schema.ts  strict mode: the published contract, with cross-field rules (@buildaharness/flow-spec)
 *   editor.ts  lenient mode: what an editor may hold while a flow is being built (@buildaharness/flow-spec/editor)
 *
 * The modes differ only where marked with `strict` below: the cross-field rules (`refined`), whether an input node
 * needs an output_schema, the minimum number of nodes, and whether unknown keys on a direct edge are kept. The
 * lenient mode drops the rules because z.discriminatedUnion() needs bare object members and the canvas must be able
 * to load a half-built flow; its own validation reports them (src/spec/validation.ts).
 *
 * After editing: `npm run build -w spec`, `npm run gen:json-schema -w spec`, and add a CHANGELOG entry.
 */
import { z } from 'zod'

type Rule<T> = [check: (value: T) => boolean, params: { message: string; path?: string[] }]

export function defineSchemas({ strict }: { strict: boolean }) {
  /** The cross-field rules of a schema. Typed as the bare schema in both modes. */
  function refined<S extends z.ZodType>(schema: S, ...rules: Rule<z.output<S>>[]): S {
    if (!strict) return schema
    return rules.reduce<z.ZodType>((result, [check, params]) => result.refine(check as (value: unknown) => boolean, params), schema) as S
  }

  const SpecVersion = z.union([z.literal('0.2.0'), z.literal('1.0.0')])

  const FlowId = z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, 'Flow ID must be kebab-case (min 2 chars, hyphens only)')

  const NodeId = z
    .string()
    .regex(/^[a-z0-9][a-z0-9-_]*$/, 'Node ID must be lowercase alphanumeric with hyphens/underscores')

  const NpmOrLocalRef = z.string().describe(
    "npm package ref '@scope/pkg/fn' or local path './path/to/fn.ts'"
  )

  // ---------------------------------------------------------------------------
  // Position (canvas only — adapters must ignore)
  // ---------------------------------------------------------------------------

  const Position = z.object({
    x: z.number(),
    y: z.number(),
  }).describe('Canvas layout coordinates. Non-semantic — adapters MUST ignore this field.')

  // ---------------------------------------------------------------------------
  // RuntimeHints
  // ---------------------------------------------------------------------------

  const AdapterName = z.enum(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'])

  const RuntimeHints = z.object({
    preferred_adapter:          AdapterName.optional(),
    compatible:                 z.array(AdapterName).optional(),
    python_version:             z.string().optional(),
    node_version:               z.string().optional(),
    langgraph_version:          z.string().optional(),
    crewai_version:             z.string().optional(),
    mastra_version:             z.string().optional(),
    ms_agent_framework_version: z.string().optional(),
  }).describe('Non-binding hints about target runtime. Adapters ignore unknown fields.')

  // ---------------------------------------------------------------------------
  // State schema with reducer hints
  // ---------------------------------------------------------------------------

  const ReducerStrategy = z
    .enum(['replace', 'append', 'merge', 'last_wins', 'custom'])
    .default('replace')
    .describe(
      'replace: last-write-wins (default). append: concat arrays. merge: deep object merge. last_wins: explicit last-write-wins (same as replace but semantically distinct). custom: fn_ref required.'
    )

  const StateField = refined(z
    .object({
      type: z.union([
        z.enum(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null']),
        z.array(z.enum(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'])),
      ]),
      description:      z.string().optional(),
      items:            z.unknown().optional(),
      properties:       z.record(z.string(), z.unknown()).optional(),
      default:          z.unknown().optional(),
      // without its default: zod 4 applies a default even inside `.optional()`, and a field without a reducer stays without one
      reducer:          ReducerStrategy.unwrap().optional().meta({ default: 'replace', description: ReducerStrategy.description }),
      reducer_fn_ref:   NpmOrLocalRef.optional(),
    }),
      [(f) => f.reducer !== 'custom' || !!f.reducer_fn_ref, { message: 'reducer_fn_ref is required when reducer is "custom"', path: ['reducer_fn_ref'] }],
    )

  const StateSchema = z.object({
    type:       z.literal('object'),
    properties: z.record(z.string(), StateField),
    required:   z.array(z.string()).optional(),
  })

  // ---------------------------------------------------------------------------
  // Shared node config fragments
  // ---------------------------------------------------------------------------

  const RuntimeSupportOverride = z.object({
    langgraph:                 z.enum(['full', 'partial', 'missing']).optional(),
    crewai:                    z.enum(['full', 'partial', 'missing']).optional(),
    mastra:                    z.enum(['full', 'partial', 'missing']).optional(),
    microsoft_agent_framework: z.enum(['full', 'partial', 'missing']).optional(),
  })

  const OutputValidator = z
    .object({
      fn_ref:       NpmOrLocalRef,
      on_fail:      z.enum(['raise', 'retry', 'skip']).default('raise'),
      max_retries:  z.number().int().min(1).max(5).optional().meta({ default: 1 }),
      retry_prompt: z.string().optional(),
    })
    .describe('Post-execution output validation. Runs after node completes, before state is updated.')

  // Error handling branch — routes a node's failure to a designated target node
  // with optional retry config. Canvas renders this as a red dashed edge.
  const RetryConfig = z.object({
    max_attempts: z.number().int().min(1).max(10).default(3),
    backoff:      z.enum(['fixed', 'exponential']).default('exponential'),
    delay_ms:     z.number().int().min(0).default(1000),
  })

  const FailBranch = z.object({
    target: NodeId,       // node id to route to on error (validated as kebab-case)
    retry:  RetryConfig.optional(),
  })

  const StructuredOutput = z
    .object({ schema: z.record(z.string(), z.unknown()) })
    .describe('Force typed JSON response from LLM. LG: .with_structured_output(). MA: structuredOutput option. SK: typed return.')

  const Condition = refined(z
    .object({
      type:    z.enum(['expr', 'fn_ref']),
      expr:    z.string().optional(),
      fn_ref:  NpmOrLocalRef.optional(),
    }),
      [(c) => (c.type === 'expr' ? !!c.expr : !!c.fn_ref), { message: 'expr required for type "expr"; fn_ref required for type "fn_ref"' }],
    )
    .describe('Branch condition. expr: JSONPath (no-code). fn_ref: code panel.')

  const InputMapping = z
    .record(z.string(), z.string())
    .describe('Maps state keys to node input params. Values are JSONPath expressions.')

  const OutputMapping = z
    .record(z.string(), z.string())
    .describe('Maps node output fields to state keys.')

  const ModelParams = z.object({
    temperature:         z.number().min(0).max(2).optional(),
    max_tokens:          z.number().int().min(1).optional(),
    top_p:               z.number().min(0).max(1).optional(),
    frequency_penalty:   z.number().min(-2).max(2).optional(),
    presence_penalty:    z.number().min(-2).max(2).optional(),
    stop:                z.array(z.string()).optional(),
  })

  // ---------------------------------------------------------------------------
  // Node base (shared by all node types)
  // ---------------------------------------------------------------------------

  const NodeBase = z.object({
    id:              NodeId,
    label:           z.string().optional(),
    description:     z.string().optional(),
    position:        Position.optional(),
    runtime_support: RuntimeSupportOverride.optional(),
  })

  // ---------------------------------------------------------------------------
  // v1 Node types
  // ---------------------------------------------------------------------------

  const InputNode = NodeBase.extend({
    type:          z.literal('input'),
    // optional in the editor: a new input node has none yet
    output_schema: (strict ? z.record(z.string(), z.unknown()) : z.record(z.string(), z.unknown()).optional()) as z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>,
  })

  const OutputNode = NodeBase.extend({
    type:         z.literal('output'),
    exit_code:    z.string().optional().meta({ default: 'success' }),
    input_schema: z.record(z.string(), z.unknown()).optional(),
  })

  const PromptRef = z.object({
    name:    z.string().min(1),
    version: z.number().int().positive().optional(),
    label:   z.string().optional(),
  })

  const LlmCallNode = NodeBase.extend({
    type:             z.literal('llm_call'),
    model:            z.string().optional(),
    system_prompt:    z.string().optional(),
    prompt_template:  z.string().optional(),
    prompt_ref:       PromptRef.optional(),
    model_params:     ModelParams.optional(),
    structured_output: StructuredOutput.optional(),
    output_key:       z.string().optional(),
    output_validator: OutputValidator.optional(),
    fail_branch:      FailBranch.optional(),
  })

  const ToolInvokeNode = NodeBase.extend({
    type:             z.literal('tool_invoke'),
    tool_id:          z.string(),
    input_map:        InputMapping.optional(),
    output_map:       OutputMapping.optional(),
    output_validator: OutputValidator.optional(),
    fail_branch:      FailBranch.optional(),
  })

  const ConditionBranch = z.object({
    condition: Condition,
    target:    z.string(),
  })

  const ConditionNode = NodeBase.extend({
    type:           z.literal('condition'),
    branches:       z.array(ConditionBranch).min(1),
    default_target: z.string(),
  })

  const ParallelForkNode = NodeBase.extend({
    type:      z.literal('parallel_fork'),
    targets:   z.array(z.string()).min(2),
    input_map: z.record(z.string(), InputMapping).optional(),
  })

  const ParallelJoinNode = refined(NodeBase.extend({
    type:         z.literal('parallel_join'),
    wait_for:     z.union([z.enum(['all', 'any']), z.number().int().min(1)]).optional().meta({ default: 'all' }),
    join_reducer: z.enum(['merge', 'append', 'fn_ref']).optional().meta({ default: 'merge' }),
    join_fn_ref:  NpmOrLocalRef.optional(),
    output_key:   z.string().optional(),
  }),
      [(n) => n.join_reducer !== 'fn_ref' || !!n.join_fn_ref, { message: 'join_fn_ref is required when join_reducer is "fn_ref"', path: ['join_fn_ref'] }],
    )

  const HitlBreakpointNode = NodeBase.extend({
    type:            z.literal('hitl_breakpoint'),
    prompt:          z.string().optional(),
    resume_schema:   z.record(z.string(), z.unknown()).optional(),
    output_key:      z.string().optional(),
    timeout_seconds: z.number().int().nullable().optional(),
    on_timeout:      z.enum(['raise', 'skip']).optional().meta({ default: 'raise' }),
  })

  const MemoryReadNode = refined(NodeBase.extend({
    type:           z.literal('memory_read'),
    store_id:       z.string(),
    retrieval_mode: z.enum(['key_value', 'semantic']).optional().meta({ default: 'key_value' }),
    key_expr:       z.string().optional(),
    query_expr:     z.string().optional(),
    top_k:          z.number().int().min(1).optional().meta({ default: 5 }),
    min_score:      z.number().min(0).max(1).optional(),
    output_key:     z.string(),
  }),
      [(n) => n.retrieval_mode !== 'key_value' || !!n.key_expr, { message: 'key_expr required when retrieval_mode is "key_value"', path: ['key_expr'] }],
      [(n) => n.retrieval_mode !== 'semantic' || !!n.query_expr, { message: 'query_expr required when retrieval_mode is "semantic"', path: ['query_expr'] }],
    )

  const MemoryWriteNode = NodeBase.extend({
    type:       z.literal('memory_write'),
    store_id:   z.string(),
    key_expr:   z.string(),
    value_expr: z.string(),
    write_mode: z.enum(['upsert', 'overwrite']).optional().meta({ default: 'upsert' }),
    tier:       z.enum(['short', 'long', 'entity', 'user']).optional().meta({ default: 'short' })
      .describe('CrewAI memory tier. short=ChromaDB, long=SQLite, entity=facts, user=prefs. Other adapters map to nearest equivalent.'),
  })

  const SubgraphNode = NodeBase.extend({
    type:       z.literal('subgraph'),
    flow_ref:   z.string(),
    input_map:  InputMapping.optional(),
    output_map: OutputMapping.optional(),
  })

  const TransformNode = refined(NodeBase.extend({
    type: z.literal('transform'),
    mode: z.enum(['mapping', 'fn_ref']),
    mapping: z
      .array(z.object({ from: z.string(), to: z.string() }))
      .optional(),
    output_map: OutputMapping.optional(),
    fn_ref: NpmOrLocalRef.optional(),
  }),
      [(n) => n.mode !== 'mapping' || (!!n.output_map) || (!!n.mapping && n.mapping.length > 0), { message: 'mode="mapping" requires either output_map or a non-empty mapping array', path: ['mapping'] }],
      [(n) => n.mode !== 'fn_ref' || !!n.fn_ref, { message: 'fn_ref is required when mode is "fn_ref"', path: ['fn_ref'] }],
    )

  // A node from the node registry (@buildaharness/nodes). The flow only names it and wires it: what it takes, returns
  // and may do is declared by the registered node, so a new node needs no change here.
  const RegisteredNode = NodeBase.extend({
    type:         z.literal('registered_node'),
    node_id:      z.string().min(1),
    node_version: z.number().int().positive(),
    config:       z.record(z.string(), z.unknown()).optional(),
    input_map:    InputMapping.optional()
      .describe('Maps node input fields to state references ($.state.<key>).'),
    output_map:   OutputMapping.optional()
      .describe('Maps node output fields to state keys. Without it the whole output is stored under the flow node id.'),
  })

  // Runs a short chain of registered nodes once for each item of a list, so that a step can read the one before it for
  // the same item. One item failing is recorded for that item; the others carry on.
  const MapStep = z.object({
    id:           z.string().min(1),
    node_id:      z.string().min(1),
    node_version: z.number().int().positive(),
    config:       z.record(z.string(), z.unknown()).optional(),
    input_map:    InputMapping.optional()
      .describe('Maps node input fields to $.item…, $.steps.<earlier step id>… or $.state.<key>.'),
  })

  const MapNodes = NodeBase.extend({
    type:        z.literal('map_nodes'),
    over:        z.string().min(1).describe('A state reference to the list, e.g. $.state.batches.'),
    steps:       z.array(MapStep).min(1),
    concurrency: z.number().int().min(1).max(32).optional(),
    output_key:  z.string().min(1)
      .describe('Receives, in item order, {status:"ok", outputs:{<step id>: …}} or {status:"error", error}.'),
  })

  // ---------------------------------------------------------------------------
  // AgentDef — top-level agents[] registry entry
  // ---------------------------------------------------------------------------

  const MemoryConfig = z.object({
    short_term: z.boolean().default(false),
    long_term:  z.boolean().default(false),
    entity:     z.boolean().default(false),
    user:       z.boolean().default(false),
  })

  const AgentDef = z.object({
    id:                z.string(),
    name:              z.string().optional(),
    role:              z.string().optional(),
    backstory:         z.string().optional(),
    goal:              z.string().optional(),
    model:             z.string().optional(),
    tools:             z.array(z.string()).optional(),
    memory_config:     MemoryConfig.optional(),
    max_iter:          z.number().int().optional().meta({ default: 10 }),
    allow_delegation:  z.boolean().optional().meta({ default: false }),
  }).describe('Named agent persona. Referenced by agent_role nodes. CrewAI: Agent(). LG: synthesised sub-graph. MA: new Agent(). MS: ChatCompletionAgent.')

  // ---------------------------------------------------------------------------
  // New v0.2 node types: AgentRoleNode, AgentDebateNode
  // ---------------------------------------------------------------------------

  const AgentRoleNodeConfig = refined(z.object({
    agent_ref:         z.string(),
    task_description:  z.string(),
    expected_output:   z.string().optional(),
    async_execution:   z.boolean().optional().meta({ default: false }),
    output_field:      z.string().optional(),
    structured_output: StructuredOutput.optional(),
    // Q28: agent memory isolation
    memory_access: z
      .enum(['isolated', 'shared'])
      .optional().meta({ default: 'isolated' })
      .describe(
        'isolated (default): agent memory is private; only the structured result written to output_field crosses into parent flow state. ' +
        'shared: agent reads/writes a named store also accessible to the parent flow, declared via memory_store_id. ' +
        'Harness validation error: async_execution + shared is disallowed — parallel agents must be isolated.'
      ),
    memory_store_id: z
      .string()
      .optional()
      .describe('Required when memory_access is "shared". Must reference a key in the flow\'s top-level memory_stores object.'),
    // Q29: per-tool human approval gate inside agent loop
    tool_approval: z
      .enum(['auto', 'human'])
      .optional().meta({ default: 'auto' })
      .describe(
        'auto (default): agent executes all tool calls without pausing. ' +
        'human: adapter synthesises an approval gate before each tool call, reusing the shared HITL checkpoint/resume mechanism (same as hitl_breakpoint). ' +
        'Manual wiring of the approval gate is not possible for runtime-determined tool calls — this is a justified exception to the composability-over-flags principle.'
      ),
  }),
      [(c) => c.memory_access !== 'shared' || !!c.memory_store_id, { message: 'memory_store_id is required when memory_access is "shared"', path: ['memory_store_id'] }],
    )

  const AgentRoleNode = NodeBase.extend({
    type:   z.literal('agent_role'),
    config: AgentRoleNodeConfig,
  }).describe('Executes an agent persona from agents[]. CR: native Task+Agent. LG: synthesised ReAct sub-graph. MA: createStep(agent). MS: ChatCompletionAgent.')

  const AgentDebateNodeConfig = refined(z.object({
    agents:                    z.array(z.string()).min(2),
    max_rounds:                z.number().int().optional().meta({ default: 10 }),
    termination_condition:     Condition.optional(),
    speaker_selection:         z.enum(['auto', 'round_robin', 'custom']).optional().meta({ default: 'auto' }),
    speaker_selection_fn_ref:  NpmOrLocalRef.optional(),
    allow_repeat_speaker:      z.boolean().optional().meta({ default: true }),
    output_field:              z.string().optional(),
  }),
      [(c) => c.speaker_selection !== 'custom' || !!c.speaker_selection_fn_ref, { message: 'speaker_selection_fn_ref required when speaker_selection is "custom"', path: ['speaker_selection_fn_ref'] }],
    )

  const AgentDebateNode = NodeBase.extend({
    type:   z.literal('agent_debate'),
    config: AgentDebateNodeConfig,
  }).describe('Multi-agent conversation loop. MS: native GroupChat/AgentGroupChat. LG/CR/MA: synthesised by adapter. Canvas shows warning for non-MS adapters.')

  // ---------------------------------------------------------------------------
  // Harness node type stubs (Phase 0) — full harness_config shapes added per-phase
  // Phase 1 adds full harness_config for gather_evidence + apply_tool_reliability
  // ---------------------------------------------------------------------------

  const HarnessNodeBase = NodeBase.extend({
    harness_config: z.record(z.string(), z.unknown()).optional(),
  })

  // Phase 10: full harness_config shapes for all canvas node types

  const WorldModelNodeConfig = z.object({
    display_mode: z.enum(['summary', 'expanded']).optional().meta({ default: 'summary' }),
    show_observations: z.boolean().optional().meta({ default: false }),
    show_contradictions: z.boolean().optional().meta({ default: true }),
    max_beliefs_shown: z.number().int().min(1).optional().meta({ default: 10 }),
  })
  const WorldModelNode = NodeBase.extend({
    type: z.literal('world_model'),
    harness_config: WorldModelNodeConfig.optional(),
  })

  const HypothesisSetNodeConfig = z.object({
    show_eliminated: z.boolean().optional().meta({ default: false }),
    max_hypotheses_shown: z.number().int().min(1).optional().meta({ default: 5 }),
  })
  const HypothesisSetNode = NodeBase.extend({
    type: z.literal('hypothesis_set'),
    harness_config: HypothesisSetNodeConfig.optional(),
  })

  const GatherEvidenceConfig = z.object({
    source_tool: z.string().min(1),
    evidence_type: z.enum(['OBSERVATION', 'INFERENCE', 'SYSTEM_ERROR']),
    reliability_override: z.enum(['HIGH', 'MEDIUM', 'LOW']).nullable().optional(),
  })
  const GatherEvidenceNode = NodeBase.extend({
    type: z.literal('gather_evidence'),
    harness_config: GatherEvidenceConfig.optional(),
  })

  const ApplyToolReliabilityConfig = z.object({
    apply_to: z.enum(['inferences_only', 'all']).default('inferences_only'),
  })
  const ApplyToolReliabilityNode = NodeBase.extend({
    type: z.literal('apply_tool_reliability'),
    harness_config: ApplyToolReliabilityConfig.optional(),
  })

  const UpdateWorldModelConfig = z.object({
    integration_mode: z.enum(['observations_only', 'infer_beliefs']).default('observations_only'),
    reliability_threshold: z.enum(['HIGH', 'MEDIUM', 'LOW']).default('HIGH'),
  })
  const UpdateWorldModelNode = NodeBase.extend({
    type: z.literal('update_world_model'),
    harness_config: UpdateWorldModelConfig.optional(),
  })

  const ControlStateNodeConfig = z.object({
    show_block_mask: z.boolean().optional().meta({ default: true }),
    show_notes: z.boolean().optional().meta({ default: false }),
  })
  const ControlStateNode = NodeBase.extend({
    type: z.literal('control_state'),
    harness_config: ControlStateNodeConfig.optional(),
  })

  const TaskGraphNodeConfig = z.object({
    show_write_domains: z.boolean().optional().meta({ default: false }),
    show_abstraction_level: z.boolean().optional().meta({ default: false }),
    max_tasks_shown: z.number().int().min(1).optional().meta({ default: 20 }),
  })
  const TaskGraphNode = NodeBase.extend({
    type: z.literal('task_graph_node'),
    harness_config: TaskGraphNodeConfig.optional(),
  })

  const VERIFICATION_LAYER_NAMES = [
    'syntax', 'unit', 'integration', 'consistency', 'requirements',
    'assumptions', 'goal_correctness', 'evidence_sufficiency', 'output_contract_partial',
  ] as const
  const VerificationGateNodeConfig = z.object({
    result_key: z.string().optional(),
    enabled_layers: z.array(z.enum(VERIFICATION_LAYER_NAMES)).optional(),
    require_adversarial_on_high_risk: z.boolean().optional().meta({ default: true }),
  })
  const VerificationGateNode = NodeBase.extend({
    type: z.literal('verification_gate'),
    harness_config: VerificationGateNodeConfig.optional(),
  })

  const RECOVERY_STRATEGY_NAMES = [
    'DIRECT_EDIT', 'TRACE_EXEC', 'BROADER_SEARCH', 'REIMPLEMENT', 'MINIMAL_FIX', 'ESCALATE',
    'REGROUND_TO_AGREEMENT', 'REFRAME_QUESTION', 'HOLD_SPACE', 'COMPRESS_STAGE',
  ] as const
  const RecoveryNodeConfig = z.object({
    strategy_order_override: z.array(z.enum(RECOVERY_STRATEGY_NAMES)).optional(),
    show_pattern_confidence: z.boolean().optional().meta({ default: true }),
    read_only:                z.boolean().optional()
      .describe('When true, the adapter skips writing this node\'s output back into state (monitor-only node).'),
  })
  const RecoveryNode = NodeBase.extend({
    type: z.literal('recovery_node'),
    harness_config: RecoveryNodeConfig.optional(),
  })

  const EvidenceStoreNodeConfig = z.object({
    show_envelopes: z.boolean().optional().meta({ default: true }),
    show_manifest: z.boolean().optional().meta({ default: true }),
    max_evidence_shown: z.number().int().min(1).optional().meta({ default: 20 }),
  })
  const EvidenceStoreNode = NodeBase.extend({
    type: z.literal('evidence_store_node'),
    harness_config: EvidenceStoreNodeConfig.optional(),
  })

  const ExperienceStoreNodeConfig = z.object({
    show_weights_heatmap: z.boolean().optional().meta({ default: true }),
    show_run_count: z.boolean().optional().meta({ default: true }),
  })
  const ExperienceStoreNode = NodeBase.extend({
    type: z.literal('experience_store_node'),
    harness_config: ExperienceStoreNodeConfig.optional(),
  })

  const ReviewerPassNodeConfig = z.object({
    show_adversarial_prior: z.boolean().optional().meta({ default: true }),
    show_findings_detail: z.boolean().optional().meta({ default: true }),
    show_reopened_tasks: z.boolean().optional().meta({ default: true }),
  })
  const ReviewerPassNode = NodeBase.extend({
    type: z.literal('reviewer_pass'),
    harness_config: ReviewerPassNodeConfig.optional(),
  })

  const ProcessConceptNodeConfig = z.object({
    concept_id: z.string().min(1),
    show_steps: z.boolean().optional().meta({ default: true }),
    show_success_criteria: z.boolean().optional().meta({ default: false }),
  })
  const ProcessConceptNode = NodeBase.extend({
    type: z.literal('process_concept'),
    harness_config: ProcessConceptNodeConfig,
  })

  // ---------------------------------------------------------------------------
  // Execution node union (the 14 v0.2 types and registered_node)
  // Note: z.union is used here (not z.discriminatedUnion) because some node
  // types (ParallelJoinNode, MemoryReadNode, TransformNode) use .refine() which
  // wraps them in ZodEffects. ZodEffects is incompatible with discriminatedUnion
  // but works fine with union.
  // ---------------------------------------------------------------------------

  const nodeMembers = [
    InputNode,
    OutputNode,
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
    AgentRoleNode,
    AgentDebateNode,
    RegisteredNode,
    MapNodes,
  ] as const
  // A discriminated union gives better errors; the strict members carry rules, which it cannot hold.
  const Node = (strict
    ? z.union(nodeMembers)
    : z.discriminatedUnion('type', [...nodeMembers])) as unknown as z.ZodDiscriminatedUnion<[...{ -readonly [K in keyof typeof nodeMembers]: (typeof nodeMembers)[K] }], 'type'>

  // ---------------------------------------------------------------------------
  // Harness node discriminated union (13 stubs — require harness_meta.enabled: true)
  // ---------------------------------------------------------------------------

  const HarnessNode = z.discriminatedUnion('type', [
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
  ])

  // AnyNode accepts both v0.2 and harness nodes — used by FlowSpec.nodes
  const AnyNode = z.union([Node, HarnessNode])

  // ---------------------------------------------------------------------------
  // Edges
  // ---------------------------------------------------------------------------

  const DirectEdgeShape = z.object({
    type:         z.literal('direct'),
    id:           z.string().optional(),
    from:         z.string(),
    to:           z.string(),
    label:        z.string().optional(),
    context_from: z.array(z.string()).optional()
      .describe('Node IDs whose outputs are injected as context. CR: Task.context. LG: state.context. MA: step input.'),
  }).describe('Fixed transition. SK/MS adapter: emitEvent/onEvent pair using edge id as event name.')
  // the canvas keeps a visual_type hint on direct edges, so the editor keeps unknown keys
  const DirectEdge = (strict ? DirectEdgeShape : DirectEdgeShape.passthrough()) as typeof DirectEdgeShape

  const ConditionalEdge = z.object({
    type: z.literal('conditional'),
    id:   z.string().optional(),
    from: z.string(),
    branches: z.array(z.object({
      condition: Condition,
      to:        z.string(),
      label:     z.string().optional(),
    })),
    default_target: z.string(),
  })

  const Edge = z.discriminatedUnion('type', [DirectEdge, ConditionalEdge])

  // ---------------------------------------------------------------------------
  // Tools
  // ---------------------------------------------------------------------------

  const ToolDef = refined(z
    .object({
      tool_ref:     NpmOrLocalRef,
      source:       z.enum(['npm', 'local', 'mcp']).optional().meta({ default: 'npm' }),
      mcp_server_url: z.string().url().optional()
        .describe('Required when source is "mcp". Must always reference an environment variable — never hardcoded in the spec. MA: native. LG: langchain-mcp-adapters. MS: custom KernelFunction wrapper. CR: BaseTool bridge adapter (RFC open).'),
      description:  z.string().optional(),
      input_schema: z.record(z.string(), z.unknown()).optional(),
      output_schema: z.record(z.string(), z.unknown()).optional(),
    }),
      [(t) => t.source !== 'mcp' || !!t.mcp_server_url, { message: 'mcp_server_url is required when source is "mcp"', path: ['mcp_server_url'] }],
    )

  // ---------------------------------------------------------------------------
  // Memory stores
  // ---------------------------------------------------------------------------

  const MemoryStoreDef = z.object({
    type: z.enum(['key_value', 'vector', 'hybrid']),
    description:     z.string().optional(),
    backend: z
      .enum(['in_memory', 'postgres', 'sqlite', 'redis', 'upstash', 'qdrant', 'pinecone', 'azure_ai_search'])
      .optional().meta({ default: 'in_memory' }),
    connection_env:  z.string().optional(),
    embedding_model: z.string().optional(),
    dimensions:      z.number().int().optional(),
    scope: z
      .enum(['thread', 'resource', 'global'])
      .optional().meta({ default: 'thread' }),
    // Q33: optional namespace for vector store partitioning
    namespace: z
      .string()
      .optional()
      .describe(
        'Optional partition key for vector stores. One store entry per namespace. ' +
        'If the namespace value contains sensitive routing information (e.g. a tenant ID), ' +
        'store it in an environment variable and reference the variable name here — never hardcode the value.'
      ),
  })

  // ---------------------------------------------------------------------------
  // Model defaults
  // ---------------------------------------------------------------------------

  const ModelDefaults = z.object({
    model:           z.string().optional(),
    embedding_model: z.string().optional(),
    model_params:    ModelParams.optional(),
  })

  // ---------------------------------------------------------------------------
  // Flow config: checkpoint, streaming, telemetry
  // ---------------------------------------------------------------------------

  const CheckpointConfig = z.object({
    enabled: z.boolean().default(false),
    backend: z
      .enum(['in_memory', 'sqlite', 'postgres', 'redis', 'dapr', 'orleans'])
      .optional().meta({ default: 'in_memory' }),
    connection_env: z.string().optional(),
    namespace:      z.string().optional(),
  })

  const StreamingConfig = z.object({
    enabled: z.boolean().default(false),
    mode: z
      .enum(['updates', 'tokens', 'debug'])
      .optional().meta({ default: 'updates' })
      .describe('updates: all runtimes. tokens: all runtimes. debug: LG only.'),
  })

  const TelemetryConfig = z.object({
    enabled: z.boolean().default(false),
    provider: z
      .enum(['langsmith', 'langfuse', 'otel', 'azure_monitor'])
      .optional(),
    project:        z.string().optional(),
    endpoint_env:   z.string().optional(),
    trace_all_nodes: z.boolean().optional().meta({ default: true }),
  })

  // ---------------------------------------------------------------------------
  // A2A config
  // ---------------------------------------------------------------------------

  const A2ASkill = z.object({
    id:          z.string(),
    name:        z.string(),
    description: z.string().optional(),
  })

  const A2AConfig = z.object({
    enabled:             z.boolean().default(false),
    agent_name:          z.string().optional(),
    agent_description:   z.string().optional(),
    version:             z.string().optional().meta({ default: '1.0.0' }),
    capabilities:        z.array(z.enum(['streaming', 'pushNotifications', 'stateTransitionHistory'])).optional(),
    authentication:      z.enum(['api_key', 'oauth2', 'none']).optional().meta({ default: 'api_key' }),
    input_schema_ref:    z.string().optional(),
    output_schema_ref:   z.string().optional(),
    skills:              z.array(A2ASkill).optional(),
  }).describe('A2A deployment config. Adapter generates AgentCard at /.well-known/agent.json and /tasks/send endpoint. hitl_breakpoint maps to A2A "input-required" state.')

  // ---------------------------------------------------------------------------
  // Flow config (updated v0.2)
  // ---------------------------------------------------------------------------

  const FlowConfig = z.object({
    checkpoint:          CheckpointConfig.optional(),
    streaming:           StreamingConfig.optional(),
    telemetry:           TelemetryConfig.optional(),
    process_type:        z.enum(['sequential', 'hierarchical', 'consensual']).optional().meta({ default: 'sequential' })
      .describe('CrewAI: Crew(process=). Other adapters ignore. hierarchical requires manager_agent_ref.'),
    manager_agent_ref:   z.string().optional()
      .describe('agents[] entry ID for hierarchical process manager. CrewAI only; required when process_type is hierarchical.'),
    a2a_config:          A2AConfig.optional(),
  })

  // ---------------------------------------------------------------------------
  // Harness meta block (v1.0.0+, optional)
  // ---------------------------------------------------------------------------

  const HarnessMeta = z.object({
    harness_version:    z.string().optional(),
    phase:              z.string().optional(),
    enabled:            z.boolean().default(false),
    input_key:          z.string().optional()
      .describe('State key the harness reads as the turn input when no tool_output is present yet. Defaults to "input" in the adapter when absent.'),
    process_concept_id: z.string().optional()
      .describe('ID of the process concept that seeds the task graph for this run. Must reference a registered concept. When absent the model performs its own decomposition.'),
  }).describe(
    'Marks a flow as harness-capable. When enabled is false (default), the adapter rejects harness node types. ' +
    'Set enabled: true only on flows that have been migrated and use harness nodes.'
  )

  // ---------------------------------------------------------------------------
  // Root FlowSpec
  // ---------------------------------------------------------------------------

  const FlowSpec = z
    .object({
      spec_version:   SpecVersion,
      id:             FlowId,
      name:           z.string().optional(),
      description:    z.string().optional(),
      runtime_hints:  RuntimeHints.optional(),
      state_schema:   StateSchema.optional(),
      agents:         z.array(AgentDef).optional(),
      nodes:          z.array(AnyNode).min(strict ? 2 : 1),
      edges:          z.array(Edge),
      tools:          z.record(z.string(), ToolDef).optional(),
      memory_stores:  z.record(z.string(), MemoryStoreDef).optional(),
      model_defaults: ModelDefaults.optional(),
      flow_config:    FlowConfig.optional(),
      harness_meta:   HarnessMeta.optional(),
    })
    .describe('Build A Harness flow spec v1.0.0 — runtime-agnostic workflow spec for LangGraph, CrewAI, Mastra, and MS Agent Framework adapters.')

  return {
    ControlStateNodeConfig,
    EvidenceStoreNodeConfig,
    ExperienceStoreNodeConfig,
    HypothesisSetNodeConfig,
    ProcessConceptNodeConfig,
    RecoveryNodeConfig,
    ReviewerPassNodeConfig,
    TaskGraphNodeConfig,
    VerificationGateNodeConfig,
    WorldModelNodeConfig,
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
  }
}
