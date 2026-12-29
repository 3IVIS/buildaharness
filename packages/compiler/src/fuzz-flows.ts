// Flows for fuzz-injection.test.ts: together they hold every node type and every section of a flow.
import type { NodeCatalogue } from './registered-nodes.js'

const HARNESS_TYPES = ['world_model', 'hypothesis_set', 'gather_evidence', 'apply_tool_reliability', 'update_world_model', 'control_state', 'task_graph_node', 'verification_gate', 'recovery_node', 'evidence_store_node', 'experience_store_node', 'reviewer_pass', 'process_concept']

const chain = (ids: string[]) => ids.slice(1).map((to, i) => ({ id: `e${i}`, type: 'direct', from: ids[i], to }))
const line = (nodes: any[]) => ({ nodes: [{ id: 'in', type: 'input', output_schema: { q: 'string' } }, ...nodes, { id: 'out', type: 'output', input_schema: { q: 'string' } }], edges: chain(['in', ...nodes.map((n) => n.id), 'out']) })

const base = { spec_version: '1.0.0', id: 'flow', name: 'Flow', label: 'l', description: 'd' }

const sections = {
  state_schema: { type: 'object', required: ['q'], properties: { q: { type: 'string', description: 'the question', default: 'x' }, items: { type: ['array', 'null'], reducer: 'append' }, m: { type: 'object', reducer: 'merge' } } },
  model_defaults: { model: 'gpt-4o-mini' },
  runtime_hints: { preferred_adapter: 'langgraph' },
  tools: {
    web_search: { source: 'npm', tool_ref: 'search', description: 'Search' },
    mine: { source: 'local', tool_ref: 'rag_utils:format_chunks', description: 'Mine', input_schema: { type: 'object', required: ['a'], properties: { a: { type: 'string' }, b: { type: 'integer', default: 1 } } } },
    flat: { source: 'local', tool_ref: 'pkg.mod:run', input_schema: { q: { type: 'string' } } },
    remote: { source: 'mcp', tool_ref: 'x', mcp_server_url: '${TAVILY_MCP_URL}', description: 'Remote' },
    stub: { source: 'npm', tool_ref: '@scope/pkg/fn' },
    sql_query: { source: 'npm', tool_ref: 'sql' },
  },
  agents: [
    { id: 'writer', name: 'Writer', role: 'Writer', goal: 'Write', backstory: 'Long', model: 'm', tools: ['mine', 'web_search'], max_iter: 3, allow_delegation: false, memory_config: { short_term: true } },
    { id: 'critic', role: 'Critic' },
  ],
  memory_stores: {
    kb: { type: 'vector', backend: 'qdrant', embedding_model: 'e', top_k: 3, description: 'kb', connection_env: 'QDRANT_URL' },
    rd: { type: 'key_value', backend: 'redis', description: 'rd' },
    pg: { type: 'key_value', backend: 'postgres' },
    mem: { type: 'key_value', backend: 'in_memory' },
  },
  flow_config: {
    checkpoint: { enabled: true, backend: 'postgres' },
    telemetry: { enabled: true, provider: 'langfuse', project: 'p', otlp_endpoint: 'http://h:4318' },
    streaming: { enabled: true, mode: 'updates' },
    process_type: 'hierarchical',
    manager_agent_ref: 'writer',
  },
}

const memory = [
  { id: 'r1', type: 'memory_read', label: 'Read', store_id: 'kb', retrieval_mode: 'semantic', query_expr: '$.state.q', top_k: 2, min_score: 0.5, output_key: 'found' },
  { id: 'r2', type: 'memory_read', store_id: 'rd', key_expr: '$.state.q', output_key: 'seen' },
  { id: 'r3', type: 'memory_read', store_id: 'pg', retrieval_mode: 'semantic', query_expr: '$.state.q', output_key: 'old' },
  { id: 'w1', type: 'memory_write', store_id: 'rd', key_expr: '$.state.q', value_expr: '$.state.answer', write_mode: 'upsert', tier: 'long' },
  { id: 'w2', type: 'memory_write', store_id: 'pg', key_expr: 'k', value_expr: '$.state.answer' },
  { id: 'w3', type: 'memory_write', store_id: 'mem', key_expr: '$.state.q', value_expr: '$.state.answer' },
]

const work = [
  { id: 'llm', type: 'llm_call', label: 'Ask', description: 'asks', model: 'm', system_prompt: 'You help.', prompt_template: 'Q: {{$.state.q}}', output_key: 'answer', model_params: { temperature: 0.1, max_tokens: 10 }, structured_output: { schema: { type: 'object', properties: { answer: { type: 'string' } } } }, fail_branch: { target: 'tool', retry: { max_attempts: 2, backoff: 'fixed', delay_ms: 1 } } },
  { id: 'tool', type: 'tool_invoke', label: 'Tool', tool_id: 'mine', input_map: { a: '$.state.q', lit: 'text' }, output_map: { result: 'answer' } },
  { id: 'tool2', type: 'tool_invoke', tool_id: 'remote', fail_branch: { target: 'tool' } },
  { id: 'fn', type: 'transform', mode: 'fn_ref', fn_ref: 'rag_utils:format_chunks' },
  { id: 'map', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.q', to: 'answer' }], output_map: { a: 'b' } },
  { id: 'hitl', type: 'hitl_breakpoint', label: 'Review', prompt: 'OK?', resume_schema: { type: 'object', properties: { approved: { type: 'string', description: 'd' } } }, output_key: 'review', timeout_seconds: 60, on_timeout: 'raise' },
  { id: 'role', type: 'agent_role', config: { agent_ref: 'writer', task_description: 'Do {{$.state.q}}', expected_output: 'text', output_field: 'draft', memory_access: 'shared', memory_store_id: 'mem', tool_approval: 'auto', async_execution: false } },
  { id: 'debate', type: 'agent_debate', config: { agents: ['writer', 'critic'], max_rounds: 2, termination_condition: { type: 'expr', expr: "$.last_message contains 'VERDICT'" }, speaker_selection: 'round_robin', allow_repeat_speaker: true, output_field: 'log', initial_message: 'Go {{$.state.q}}' } },
  { id: 'sub', type: 'subgraph', flow_ref: 'other-flow', input_map: { q: '$.state.q' }, output_map: { answer: 'answer' } },
  { id: 'approve', type: 'agent_role', config: { agent_ref: 'critic', task_description: 'Check', tool_approval: 'human' } },
  { id: 'odd', type: 'annotation', label: 'note' },
]

const routing = {
  ...base,
  ...sections,
  nodes: [
    { id: 'in', type: 'input' },
    { id: 'first', type: 'llm_call', output_key: 'answer', context_from: ['in'] },
    { id: 'route', type: 'condition', label: 'Route', default_target: 'fork', branches: [{ condition: { type: 'expr', expr: "$.state.answer == 'yes'" }, target: 'first' }, { condition: { expr: '$.state.answer', op: 'contains', value: 'no' }, target: 'fork' }] },
    { id: 'fork', type: 'parallel_fork', targets: ['a', 'b'] },
    { id: 'a', type: 'llm_call', output_key: 'a' },
    { id: 'b', type: 'agent_role', config: { agent_ref: 'writer', task_description: 'B', output_field: 'b' } },
    { id: 'join', type: 'parallel_join', wait_for: 'all', join_reducer: 'fn_ref', join_fn_ref: 'rag_utils:format_chunks', output_key: 'joined' },
    { id: 'more', type: 'llm_call', output_key: 'm' },
    { id: 'out', type: 'output' },
  ],
  edges: [
    { id: 'e0', type: 'direct', from: 'in', to: 'first' },
    { id: 'e1', type: 'direct', from: 'first', to: 'route', context_from: ['first'] },
    { id: 'e2', type: 'direct', from: 'fork', to: 'a' },
    { id: 'e3', type: 'direct', from: 'fork', to: 'b' },
    { id: 'e4', type: 'direct', from: 'a', to: 'join', context_from: 'first' },
    { id: 'e5', type: 'direct', from: 'b', to: 'join' },
    { id: 'e6', type: 'conditional', from: 'join', default_target: 'out', branches: [{ condition: { type: 'expr', expr: '$.state.a != null' }, to: 'more', label: 'again' }] },
    { id: 'e7', type: 'direct', from: 'more', to: 'out' },
  ],
}

const harnessNodes = HARNESS_TYPES.map((type, i) => ({
  id: `h${i}`,
  type,
  label: type,
  harness_config: { source_tool: 'web', evidence_type: 'OBSERVATION', reliability_override: 'LOW', apply_to: 'all', result_key: 'answer', enabled_layers: ['syntax'], concept_id: 'c', show_notes: true, max_tasks_shown: 2, strategy_order_override: ['ESCALATE'], read_only: false },
}))

export const fuzzFlows: Record<string, any> = {
  work: { ...base, ...sections, ...line(work) },
  memory: { ...base, ...sections, ...line(memory) },
  routing,
  harness: { ...base, ...sections, flow_config: {}, harness_meta: { enabled: true, input_key: 'q' }, ...line(harnessNodes) },
  // CrewAI's hybrid mode: a harness flow with fn_ref transforms
  hybrid: { ...base, ...sections, flow_config: { checkpoint: { enabled: true } }, harness_meta: { enabled: true }, ...line([...memory, work[3], { id: 'r', type: 'agent_role', config: { agent_ref: 'writer', task_description: 'T', output_field: 'd' } }, { ...work[3], id: 'fn2' }, work[5], work[7], work[8]]) },
  // CrewAI's plain tasks: nothing that needs a Python step
  plain: { ...base, ...sections, ...line([work[0], work[1], work[5], work[6], work[10]]) },
  nodes: {
    ...base,
    state_schema: { type: 'object', properties: { names: { type: 'array' }, name: { type: 'string' }, total: { type: 'number' }, results: { type: 'array' } } },
    ...line([
      { id: 'one', type: 'registered_node', label: 'One', node_id: 'test.counter', node_version: 1, config: { note: 'n' }, input_map: { name: '$.state.name' }, output_map: { total: 'total' } },
      { id: 'each', type: 'map_nodes', over: '$.state.names', output_key: 'results', concurrency: 2, steps: [{ id: 'count', node_id: 'test.counter', node_version: 1, input_map: { name: '$.item' } }, { id: 'ask', node_id: 'test.judge', node_version: 1, input_map: { text: '$.steps.count.total' } }] },
    ]),
  },
}

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties })
const support = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' }

export const fuzzCatalogue = {
  nodes: [
    { id: 'test.counter', version: 1, kind: 'code', support, input: object({ name: { type: 'string' } }), output: object({ total: { type: 'number' } }) },
    { id: 'test.judge', version: 1, kind: 'model', support, input: object({ text: { type: 'number' } }), output: object({ verdicts: { type: 'array', items: object({ ok: { type: 'boolean' } }) } }), prompts: { judge: { text: 'Judge.', slots: [] } }, answer: { system: 'judge', user: 'text', list: 'verdicts', output: 'verdicts', maxTokens: 100 } },
  ],
} as unknown as NodeCatalogue

// settings added to every object of every flow, whether or not a compiler reads them there
export const FUZZ_SETTINGS = 'name label description role backstory goal title id type from to target default_target store_id tool_id output_key output_field output_map input_map flow_ref mode backend tier scope write_mode retrieval_mode memory_access tool_approval source process_type speaker_selection join_reducer wait_for provider on_timeout memory_store_id reducer input_key result_key concept_id targets context_from tools tool_ref fn_ref join_fn_ref speaker_selection_fn_ref connection_env model embedding_model namespace mcp_server_url agent_ref manager_agent_ref agents project otlp_endpoint system_prompt prompt_template prompt task_description expected_output initial_message key_expr query_expr value_expr over expr condition branches config harness_config model_params fail_branch retry max_attempts max_iter max_tokens temperature top_k min_score timeout_seconds max_rounds allow_delegation allow_repeat_speaker enabled value op items properties default required input_schema output_schema resume_schema schema state_schema structured_output steps node_id node_version mapping termination_condition enabled_layers concurrency'.split(' ')
