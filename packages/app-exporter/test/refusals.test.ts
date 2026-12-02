// @vitest-environment node
// Design 5, "Exports in addition": always an error with the design path of the problem, never a stub or a silent drop.
import { describe, expect, it } from 'vitest'
import { ExportError, loadPartCatalogue } from '../src/index.js'
import { docTriage, exportDesign, notes } from './designs.js'

// The shipped descriptions, for the tests of what the exporter refuses for support; the others lower with every part claimed.
const shipped = (): { catalogue: ReturnType<typeof loadPartCatalogue> } => ({ catalogue: loadPartCatalogue() })

function refused(design: unknown, options: Parameters<typeof exportDesign>[1] = { runtime: 'langgraph' }): ExportError {
  try {
    exportDesign(design, options)
  } catch (e) {
    expect(e).toBeInstanceOf(ExportError)
    return e as ExportError
  }
  throw new Error('the design was not refused')
}
const paths = (e: ExportError): string[] => e.issues.map((i) => i.path)

describe('the framework', () => {
  it('refuses a Mastra export of an action with a decision: an imported step cannot ask for approval', () => {
    const issues = refused(docTriage(), { runtime: 'mastra' }).issues
    expect(issues.map((i) => i.path)).toEqual(['actions.move', 'actions.undo'])
    expect(issues.every((i) => i.message.includes('cannot ask for'))).toBe(true)
  })

  it('refuses a name that is no framework, and lists the ones there are', () => {
    const e = refused(docTriage(), { runtime: 'autogen' })
    expect(e.issues[0]!.message).toContain('langgraph, crewai, microsoft_agent_framework, mastra')
  })
})

describe('parts and support', () => {
  it('exports the document app to LangGraph and CrewAI with the shipped descriptions: parts.file_move has its decision cases there', () => {
    for (const runtime of ['langgraph', 'crewai'] as const) {
      expect(exportDesign(docTriage(), { runtime, catalogue: loadPartCatalogue() }).flows.map((f) => f.name)).toContain('apply_move')
    }
  })

  it('refuses a part whose support is missing in the shipped descriptions: parts.file_move has no case in Mastra', () => {
    const e = refused(docTriage(), { runtime: 'mastra', catalogue: loadPartCatalogue() })
    expect(paths(e)).toEqual(['decisions.move.part', 'decisions.undo.part'])
    expect(e.issues[0]!.message).toContain('not supported in mastra')
  })

  it('refuses a part no case has run in Microsoft Agent Framework: the message says so', () => {
    const e = refused(docTriage(), { runtime: 'microsoft_agent_framework', ...shipped() })
    expect(e.issues.length).toBeGreaterThan(0)
    expect(paths(e)).toEqual(['decisions.move.part', 'decisions.undo.part'])
    expect(e.issues.every((i) => i.message.includes('not supported in microsoft_agent_framework (support: missing)'))).toBe(true)
    expect(e.issues.every((i) => i.message.includes('no test has run it in microsoft_agent_framework yet'))).toBe(true)
  })

  it.each(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const)('exports the note-check design to %s with the shipped descriptions', (runtime) => {
    const d = notes()
    d.judgements.keep_or_drop.temperature = 0
    expect(exportDesign(d, { runtime, ...shipped() }).flows.length).toBeGreaterThan(0)
  })

  it('refuses a part the catalogue does not know', () => {
    const d = docTriage()
    d.actions.list.flow.nodes[1].node_id = 'parts.nope'
    expect(paths(refused(d))).toContain('actions.list.flow.nodes[1].node_id')
  })

  it('refuses a hand-written step: an export is made from the design alone', () => {
    const d = docTriage()
    d.app_steps = { custom: { description: 'a step', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } }
    expect(paths(refused(d))).toEqual(['app_steps'])
  })

  it('refuses a node type that is not a shared part, with its place in the design', () => {
    const d = docTriage()
    d.actions.list.flow.nodes.splice(2, 0, { id: 'ask', type: 'llm_call', config: {} })
    expect(paths(refused(d))).toEqual(['actions.list.flow.nodes[2].type'])
  })

  it('refuses a secret in the design', () => {
    const d = docTriage()
    d.actions.review.description = 'key sk-abcdefghijklmnopqrstuvwxyz0123456789'
    expect(paths(refused(d))[0]).toBe('actions.review.description')
  })

  it('refuses an extractor port: platform code an export has no place for', () => {
    const d = docTriage()
    d.ports.word = { kind: 'extractor', extension: '.docx', format: 'word' }
    expect(refused(d).issues.length).toBeGreaterThan(0)
  })
})

describe('what an export cannot say', () => {
  it('refuses a temperature other than 0: the compilers ask at 0 and would drop it', () => {
    const d = docTriage()
    d.judgements.needs_action.temperature = 0.4
    expect(refused(d).issues).toEqual([{ path: 'judgements.needs_action.temperature', message: expect.stringContaining('temperature 0') }])
  })

  it('refuses an enum on a number: the export\'s answer checker reads enums of strings only', () => {
    const d = docTriage()
    d.judgements.needs_action.entry.properties.score = { type: 'integer', enum: ['1', '2'] }
    expect(paths(refused(d))).toEqual(['judgements.needs_action.entry.properties.score'])
  })

  it('warns when the answer has no limit, and the export sets one', () => {
    const d = docTriage()
    delete d.judgements.needs_action.max_tokens
    const r = exportDesign(d, { runtime: 'langgraph' })
    expect(r.warnings).toContain('judgements.needs_action.max_tokens is not set: the export limits an answer to 4096 tokens.')
    expect(JSON.parse(r.files.find((f) => f.path === 'manifest.json')!.content).nodes.find((n: any) => n.kind === 'model').answer.maxTokens).toBe(4096)
  })

  it('refuses two actions that would be exported under one name', () => {
    const d = docTriage()
    d.actions['plan-move'] = structuredClone(d.actions.list)
    d.actions['plan-move'].flow.id = 'plan-move'
    const e = refused(d)
    expect(e.issues).toEqual([{ path: 'actions.plan-move', message: expect.stringContaining('"plan_move"') }])
  })
})

describe('--only', () => {
  it('refuses an action the design does not have', () => {
    expect(refused(docTriage(), { runtime: 'langgraph', only: ['review', 'nothing'] }).issues).toEqual([{ path: '--only', message: expect.stringContaining('"nothing" is not an action') }])
  })

  it('without it, one action that cannot be exported fails the whole export; with it, the rest is exported and the README says what is left', () => {
    const d = docTriage()
    d.decisions.move.part = 'parts.nope@1'
    expect(paths(refused(d))).toContain('decisions.move.part')
    const r = exportDesign(d, { runtime: 'langgraph', only: ['review', 'list'] })
    expect(r.flows.map((f) => f.action)).toEqual(['review', 'list'])
    expect(r.files.find((f) => f.path === 'README.md')!.content).toContain('`move`, `undo`')
  })

  it('still refuses a problem in an action that is asked for', () => {
    const d = docTriage()
    d.decisions.move.part = 'parts.nope@1'
    expect(paths(refused(d, { runtime: 'langgraph', only: ['move'] }))).toContain('decisions.move.part')
  })

  it('still refuses a problem that belongs to no action', () => {
    const d = docTriage()
    d.app_steps = { custom: { description: 'a step', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } }
    expect(paths(refused(d, { runtime: 'langgraph', only: ['list'] }))).toEqual(['app_steps'])
  })
})
