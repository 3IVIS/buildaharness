// @vitest-environment node
// What the Microsoft Agent Framework output holds for each node type, and when it imports what.
// Ported from adapter/tests/test_maf_adapter.py (the compile_maf tests; its HTTP endpoint tests are not here).
// That the generated Python parses and runs is checked by adapter/tests/test_generated_code_parses.py and
// test_export_support.py; this file checks what is generated.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileMaf } from './maf'
import type { RawSpec } from './types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')

type Node = Record<string, unknown> & { id: string; type: string }

/** input -> the given nodes in a chain -> output. */
const chain = (nodes: Node[], extra: Record<string, unknown> = {}): RawSpec => {
  const all: Node[] = [{ id: 'start', type: 'input' }, ...nodes, { id: 'end', type: 'output' }]
  return {
    spec_version: '0.2.0',
    id: 'f',
    name: 'F',
    nodes: all,
    edges: all.slice(1).map((n, i) => ({ type: 'direct', from: all[i]!.id, to: n.id })),
    ...extra,
  } as unknown as RawSpec
}

const minimal = chain([])
const llm = chain([{ id: 'gen', type: 'llm_call', system_prompt: 'You are a writer.', prompt_template: 'Write about {{$.state.input}}', output_key: 'draft', model: 'gpt-4o-mini' }])
const hitl = chain([{ id: 'review', type: 'hitl_breakpoint', prompt: 'Please review the content.', output_key: 'review', resume_schema: { type: 'object', properties: { approved: { type: 'boolean' } } } }])

const parallel = {
  spec_version: '0.2.0',
  id: 'parallel-flow',
  nodes: [
    { id: 'start', type: 'input' },
    { id: 'fork', type: 'parallel_fork' },
    { id: 'branch_a', type: 'transform', mode: 'mapping', mapping: [] },
    { id: 'branch_b', type: 'transform', mode: 'mapping', mapping: [] },
    { id: 'join', type: 'parallel_join', join_reducer: 'merge', output_key: 'merged' },
    { id: 'end', type: 'output' },
  ],
  edges: [['start', 'fork'], ['fork', 'branch_a'], ['fork', 'branch_b'], ['branch_a', 'join'], ['branch_b', 'join'], ['join', 'end']].map(([from, to]) => ({ type: 'direct', from, to })),
} as unknown as RawSpec

const condition = {
  spec_version: '0.2.0',
  id: 'condition-flow',
  nodes: [
    { id: 'start', type: 'input' },
    {
      id: 'check',
      type: 'condition',
      branches: [
        { condition: { expr: '$.state.score', op: 'gte', value: 0.8 }, target: 'high_branch' },
        { condition: { expr: '$.state.score', op: 'lt', value: 0.8 }, target: 'low_branch' },
      ],
      default_target: 'low_branch',
    },
    { id: 'high_branch', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.score', to: '$.output.result' }] },
    { id: 'low_branch', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.score', to: '$.output.result' }] },
    { id: 'end', type: 'output' },
  ],
  edges: [['start', 'check'], ['check', 'high_branch'], ['check', 'low_branch'], ['high_branch', 'end'], ['low_branch', 'end']].map(([from, to]) => ({ type: 'direct', from, to })),
} as unknown as RawSpec

const debateFlow = JSON.parse(readFileSync(join(ROOT, 'flows/05-debate-agent-a2a-flow.json'), 'utf8')) as RawSpec

const code = (spec: RawSpec) => compileMaf(spec).code

describe('compileMaf: the frame', () => {
  it('says so for an empty spec, without warnings', () => {
    const result = compileMaf({} as RawSpec)
    expect(result.code).toContain('Empty spec')
    expect(result.warnings).toEqual([])
  })

  it.each(['def run_flow(', 'async def _run_flow_async(', 'def _resolve(', 'def _render(', 'class _HitlPause(Exception)', 'async def _exec_node('])(
    'a minimal flow holds %s',
    (piece) => {
      expect(code(minimal)).toContain(piece)
    },
  )

  it('imports Semantic Kernel only for a flow that needs it', () => {
    expect(code(minimal)).not.toContain('semantic_kernel')
    for (const piece of ['from semantic_kernel import Kernel', 'from semantic_kernel.connectors.ai.open_ai import OpenAIChatCompletion', 'def _make_kernel(']) {
      expect(code(llm)).toContain(piece)
    }
  })

  it('calls tool stubs directly, with no kernel plugins, when no agent uses the tools', () => {
    const generated = code(chain([{ id: 'inv', type: 'tool_invoke', tool_id: 'search' }], { tools: { search: { description: 'Search the web', source: 'npm' } } }))
    for (const absent of ['semantic_kernel', '@kernel_function', '_PLUGINS']) expect(generated).not.toContain(absent)
    expect(generated).toContain('_TOOL_STUBS')
  })

  it('sets up telemetry only when it is enabled', () => {
    const traced = code(chain([], { flow_config: { telemetry: { enabled: true, provider: 'langfuse' } } }))
    for (const piece of ['_setup_telemetry', 'TracerProvider', 'OTLPSpanExporter']) expect(traced).toContain(piece)
    expect(code(minimal)).not.toContain('_setup_telemetry')
  })
})

describe('compileMaf: node types', () => {
  it('llm_call asks the chat model and returns its output_key', () => {
    const generated = code(llm)
    for (const piece of ['async def node_gen(', 'ChatHistory', 'get_chat_message_contents', "'draft'"]) expect(generated).toContain(piece)
  })

  it('llm_call without output_key warns', () => {
    expect(compileMaf(chain([{ id: 'gen', type: 'llm_call', prompt_template: 'Hello' }])).warnings.join('\n')).toContain('output_key')
  })

  it('tool_invoke calls the registered tool', () => {
    const generated = code(
      chain([{ id: 'search', type: 'tool_invoke', tool_id: 'web_search', input_map: { query: '$.state.input' }, output_map: { results: 'result' } }], {
        tools: { web_search: { description: 'Search the web', source: 'npm', tool_ref: '@tavily/search' } },
      }),
    )
    expect(generated).toContain('async def node_search(')
    expect(generated).toContain('_TOOL_STUBS.web_search')
  })

  it('tool_invoke of an unknown tool warns, naming it', () => {
    expect(compileMaf(chain([{ id: 't1', type: 'tool_invoke', tool_id: 'ghost_tool' }])).warnings.join('\n')).toContain('ghost_tool')
  })

  it('an MCP tool is called over HTTP at its configured server', () => {
    const generated = code(
      chain([{ id: 'search', type: 'tool_invoke', tool_id: 'web_search' }], {
        tools: { web_search: { description: 'Tavily search', source: 'mcp', tool_ref: 'web-search', mcp_server_url: '${TAVILY_MCP_URL}' } },
      }),
    )
    expect(generated).toContain('httpx')
    expect(generated).toContain('TAVILY_MCP_URL')
  })

  it('a mapping transform resolves its sources from the state', () => {
    const generated = code(chain([{ id: 'fmt', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.input', to: '$.output.text' }] }]))
    expect(generated).toContain('async def node_fmt(')
    expect(generated).toContain("_resolve(state, '$.state.input')")
  })

  it('hitl_breakpoint pauses with its node id and the fields of its resume schema', () => {
    const generated = code(hitl)
    expect(generated).toContain('async def node_review(')
    expect(generated).toMatch(/_ask_human\(\s+node_id='review',/)
    expect(generated).toContain("fields=['approved'],")
    expect(generated).toContain("return {'review': answer}")
    expect(generated).toContain('raise _HitlPause(node_id=node_id, prompt=prompt, fields=fields)')
    // checkpointed resume is not done: the output says so
    expect(generated.toLowerCase()).toContain('checkpoint')
  })

  it.each([
    ['memory_read', { id: 'read1', type: 'memory_read', store_id: 'kv_store', retrieval_mode: 'key_value', key_expr: '$.state.input', output_key: 'doc' }, "_store_get('kv_store'"],
    ['memory_write', { id: 'write1', type: 'memory_write', store_id: 'kv_store', key_expr: '$.state.input', value_expr: '$.state.draft', write_mode: 'upsert' }, "_store_set('kv_store'"],
  ])('%s reaches its store', (_type, node, call) => {
    const generated = code(chain([node]))
    expect(generated).toContain(`async def node_${node.id}(`)
    expect(generated).toContain(call)
  })

  it('a fork and join run the branches with asyncio.gather', () => {
    const generated = code(parallel)
    expect(generated).toContain('asyncio.gather(')
    expect(generated).toContain('_par_results')
  })

  it('a condition gets a router with every branch and the default, and the runner dispatches on it', () => {
    const generated = code(condition)
    expect(generated).toContain('def route_check(')
    expect(generated).toContain("if (lambda _v: _v is not None and _v >= 0.8)(_resolve(state, '$.state.score')):\n        return 'high_branch'")
    expect(generated).toContain("_v < 0.8)(_resolve(state, '$.state.score')):\n        return 'low_branch'")
    expect(generated).toContain("return 'low_branch'  # default_target")
    expect(generated).toContain('_route_check = route_check(state)')
    expect(generated).toContain('if _route_check ==')
  })
})

describe('compileMaf: agents and debate (reference flow 05)', () => {
  const result = compileMaf(debateFlow)

  it('maps agent_role to ChatCompletionAgent and agent_debate to AgentGroupChat', () => {
    for (const piece of [
      'async def node_prepare_position(', 'async def node_debate(', 'ChatCompletionAgent', 'AgentGroupChat', 'KernelFunctionTerminationStrategy',
      'KernelFunctionFromPrompt', 'ChatMessageContent', 'AuthorRole', 'async for msg in group_chat.invoke()', 'context_from',
    ]) {
      expect(result.code).toContain(piece)
    }
  })

  it('warns that the debate is a native match', () => {
    expect(result.warnings.filter((w) => w.includes('NATIVE MAF'))).toHaveLength(1)
  })

  it('takes the termination keyword from the expression', () => {
    expect(result.code).toContain('VERDICT')
  })

  it('an agent with human tool approval pauses', () => {
    const spec = JSON.parse(JSON.stringify(debateFlow)) as { nodes: Array<{ type: string; config?: Record<string, unknown> }> }
    spec.nodes.find((n) => n.type === 'agent_role')!.config!['tool_approval'] = 'human'
    expect(code(spec as unknown as RawSpec).split('_ask_human(').length).toBeGreaterThan(result.code.split('_ask_human(').length)
  })

  it.each(['writer', 'my-agent', 'a senior writer'])('human approval for the agent_ref %j is accepted', (ref) => {
    const spec = chain([{ id: 'wr', type: 'agent_role', config: { agent_ref: ref, task_description: 'Do task', output_field: 'result', tool_approval: 'human' } }], {
      agents: [{ id: ref, role: 'Role', goal: 'Goal' }],
    })
    expect(code(spec)).toContain('_ask_human(')
  })
})
