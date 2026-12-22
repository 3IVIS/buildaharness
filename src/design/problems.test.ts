import { describe, expect, it } from 'vitest'
import { explainProblems, problemMarks } from './problems'

const draft = { actions: { list: { flow: { nodes: [{ id: 'start', type: 'input' }, { id: 'list', type: 'registered_node' }, { id: 'judge', type: 'registered_node' }, { id: 'done', type: 'output' }] } } } }
const title = (_a: string, id: string) => ({ judge: 'Judge', list: 'List' } as Record<string, string>)[id] ?? id

describe('explainProblems', () => {
  it('says where a problem is by the names on the canvas, and what to do about a missing setting', () => {
    const [p] = explainProblems([{ path: 'actions.list.flow.nodes[2].config.judgement', message: 'is required: the name of a judgement' }], draft, title)
    expect(p).toMatchObject({ action: 'list', nodeId: 'judge', where: 'In “list”, the step “Judge”', headline: 'It needs a setting: judgement.', next: 'Open the step and choose it.' })
  })
  it('says a step\'s unconnected input in plain words', () => {
    const [p] = explainProblems([{ path: 'actions.list.flow.nodes[2].input_map', message: 'required input "items" of "parts.judge_batch" is not wired' }], draft, title)
    expect(p!.headline).toMatch(/not connected/)
    expect(p!.nodeId).toBe('judge')
  })
  it('keeps the checker\'s own text for what it cannot explain, and for problems that are not in a step', () => {
    const issues = [{ path: 'actions.list.flow.nodes[1].type', message: 'unknown node type' }, { path: 'identity.id', message: 'must be kebab-case' }]
    const [a, b] = explainProblems(issues, draft, title)
    expect(a).toMatchObject({ nodeId: 'list', headline: 'unknown node type' })
    expect(b).toMatchObject({ where: '', headline: 'must be kebab-case' })
    expect(b!.nodeId).toBeUndefined()
  })
  it('survives a path into a step that is not there', () => {
    const [p] = explainProblems([{ path: 'actions.nope.flow.nodes[9].config.x', message: 'm' }], draft, title)
    expect(p!.where).toBe('In “nope”')
    expect(p!.nodeId).toBeUndefined()
  })
  it('gives a canvas box a line for each problem in its step', () => {
    const marks = problemMarks(explainProblems([
      { path: 'actions.list.flow.nodes[2].config.judgement', message: 'x' },
      { path: 'actions.list.flow.nodes[2].input_map', message: 'y' },
      { path: 'identity.id', message: 'z' },
    ], draft, title))
    expect([...marks.keys()]).toEqual(['list::judge'])
    expect(marks.get('list::judge')).toEqual(['It needs a setting: judgement', 'Something this step needs is not connected to anything'])
  })
})
