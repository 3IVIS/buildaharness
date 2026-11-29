// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { checkExpression, prepareForCodegen, UnsafeSpecError } from './codegen-guard'
import { compileMastra } from './mastra'

describe('condition expressions', () => {
  it.each([
    '$.state.answer',
    "$.state.answer == 'ok'",
    '$.state.items[0].score >= 0.5 && !$.state.done',
    "$.last_message contains 'VERDICT'",
    '($.state.a == true || $.state.b != null) and not $.state.c',
    'True',
    '',
  ])('accepts %j', (expression) => {
    expect(() => checkExpression(expression)).not.toThrow()
  })

  it.each([
    "len('x') > 0",
    "len('x') > 0 && True",
    "__import__('os')",
    "$.state.a && open('f')",
    '$.state.a.__class__()',
    "$.state['a']",
    "state.get('message') == 'yes'",
    "$.state.a == '{x}'",
    '1; 2',
    '(1)(2)',
    '$.state.a ==',
    'True\u00a0&& False',
  ])('refuses %j', (expression) => {
    expect(() => checkExpression(expression)).toThrow(UnsafeSpecError)
  })
})

describe('what is written into code', () => {
  it.each([
    { id: 'a', type: 'agent_debate', config: { max_rounds: '2: x' } },
    { id: 'a', type: 'world_model', harness_config: { max_beliefs_shown: '1]; x()' } },
    { id: 'a', type: 'agent_role', config: { agent_ref: "it's complex" } },
    { id: "a')\nx()", type: 'input' },
  ])('refuses %j', (node) => {
    expect(() => prepareForCodegen({ nodes: [node] })).toThrow(UnsafeSpecError)
  })

  it('keeps an environment variable in an MCP address', () => {
    const spec = { nodes: [], tools: { t: { tool_ref: 'x', source: 'mcp', mcp_server_url: '${MCP_URL}/sse?k=1' } } }
    expect(prepareForCodegen(spec)).toEqual(spec)
  })

  it('does not let a backslash close a template string', () => {
    const { code } = compileMastra({
      id: 'x',
      nodes: [{ id: 'in', type: 'input' }, { id: 'ask', type: 'llm_call', prompt_template: 'a\\`+process.exit()+`' }],
      edges: [{ from: 'in', to: 'ask' }],
    })
    expect(code).toContain('a\\\\\\`+process.exit()+\\`')
  })
})
