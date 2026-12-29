// An export must not quietly lose a control: each of these once ran a step that should have waited, or lost a step.
import { describe, expect, it } from 'vitest'
import { SpecError } from './check-shape'
import { compileCrewAI } from './crewai'
import { compileLangGraph } from './langgraph'
import { compileMastra } from './mastra'

const chain = (...nodes: Record<string, unknown>[]) => ({ id: 'flow-one', nodes, edges: nodes.slice(1).map((n, i) => ({ type: 'direct', from: nodes[i]!['id'], to: n['id'] })) })
const input = { id: 'in', type: 'input' }
const gate = (id: string) => ({ id, type: 'hitl_breakpoint' })
const send = (id: string) => ({ id, type: 'tool_invoke', tool_ref: 'send' })
const agent = { id: 'writer', type: 'agent_role', config: { agent_ref: 'w', tool_approval: 'human' } }
const withTools = { ...chain(input, agent), agents: [{ id: 'w', tools: ['send'] }], tools: { send: { source: 'local', tool_ref: 'pkg:send' } } }

describe('an export keeps a control or refuses', () => {
  it.each([['LangGraph', compileLangGraph], ['CrewAI', compileCrewAI]])('%s refuses two ids that would give one step', (_, compile) => {
    expect(() => compile(chain(input, gate('send-mail'), send('send_mail')))).toThrow(SpecError)
  })

  it.each([['Mastra', compileMastra], ['CrewAI', compileCrewAI]])('%s refuses approval of tool calls it could not hold', (_, compile) => {
    expect(() => compile(withTools)).toThrow(/tool_approval=human/)
  })

  it('Mastra refuses a parallel branch with more than one step', () => {
    const nodes = [input, { id: 'fork', type: 'parallel_fork', targets: ['a', 'other'] }, { id: 'a', type: 'llm_call' }, gate('check'), { id: 'other', type: 'llm_call' }, { id: 'join', type: 'parallel_join' }]
    const edges = [['in', 'fork'], ['fork', 'a'], ['fork', 'other'], ['a', 'check'], ['check', 'join'], ['other', 'join']].map(([from, to]) => ({ type: 'direct', from, to }))
    expect(() => compileMastra({ id: 'flow-one', nodes, edges })).toThrow(/more than one step/)
  })

  it('LangGraph takes only an explicit yes as approval of tool calls', () => {
    expect(compileLangGraph(withTools).code).toContain("not in ('true', 'yes')")
  })

  it('CrewAI stops after a breakpoint unless the answer is yes', () => {
    const { code } = compileCrewAI(chain(input, gate('check'), send('go')))
    expect(code).toContain("callback=_require_yes('check')")
    expect(code).toContain("!= 'yes'")
  })

  it('a backslash in the flow name does not break the docstring', () => {
    expect(compileLangGraph({ ...chain(input, send('go')), name: 'C:\\Users\\N' }).code).toContain('C:\\\\Users\\\\N')
  })
})
