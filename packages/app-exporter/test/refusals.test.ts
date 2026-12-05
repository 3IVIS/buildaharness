// @vitest-environment node
// Design 5, "Exports in addition": always an error with the design path of the problem, never a stub or a silent drop.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ExportError, loadPartCatalogue } from '../src/index.js'
import { refusedKeys } from '../src/plan.js'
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
  it('exports an action with a decision to Mastra: the apply step suspends for the host to approve', () => {
    const result = exportDesign(docTriage(), { runtime: 'mastra' })
    const apply = result.files.find((f) => f.path === 'mastra/apply_move.mjs')!.content
    expect(apply).toContain('await suspend({ approval:')
    expect(apply).toContain('resumeData.approved !== true')
    expect(result.files.find((f) => f.path === 'host/mastra-steps.ts')!.content).toContain('approve: async () => context.approved === true')
  })

  it('refuses a name that is no framework, and lists the ones there are', () => {
    const e = refused(docTriage(), { runtime: 'autogen' })
    expect(e.issues[0]!.message).toContain('langgraph, crewai, microsoft_agent_framework, mastra')
  })
})

describe('parts and support', () => {
  it('exports the document app to every framework with the shipped descriptions: parts.file_move has its decision cases in each', () => {
    for (const runtime of ['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const) {
      expect(exportDesign(docTriage(), { runtime, ...shipped() }).flows.map((f) => f.name)).toContain('apply_move')
    }
  })

  it('refuses a part whose support is missing in a framework, and says no test has run it there', () => {
    const catalogue = loadPartCatalogue()
    const without = {
      ...catalogue,
      parts: catalogue.parts.map((p) => (p.id === 'parts.file_move' ? { ...p, support: { ...p.support, mastra: 'missing' as const }, supportCases: {} } : p)),
    }
    const e = refused(docTriage(), { runtime: 'mastra', catalogue: without })
    expect(paths(e)).toEqual(['decisions.move.part', 'decisions.undo.part'])
    expect(e.issues.every((i) => i.message.includes('not supported in mastra (support: missing)'))).toBe(true)
    expect(e.issues.every((i) => i.message.includes('no test has run it in mastra yet'))).toBe(true)
  })

  it.each(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const)('exports the note-check design to %s with the shipped descriptions', (runtime) => {
    const d = notes()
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
  it('refuses an enum on a number: the export\'s answer checker reads enums of strings only', () => {
    const d = docTriage()
    d.judgements.needs_action.entry.properties.score = { type: 'integer', enum: ['1', '2'] }
    expect(paths(refused(d))).toEqual(['judgements.needs_action.entry.properties.score'])
  })

  it('refuses an enum on a number inside a list of an answer entry', () => {
    const d = docTriage()
    d.judgements.needs_action.entry.properties.items = { type: 'array', items: { type: 'object', properties: { score: { type: 'integer', enum: ['1', '2'] } } } }
    expect(paths(refused(d))).toEqual(['judgements.needs_action.entry.properties.items.items.properties.score'])
  })

  it.each(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const)('exports a list and length limits in an answer entry in %s: the checker the compilers write reads them', (runtime) => {
    const d = docTriage()
    d.judgements.needs_action.entry.properties.items = { type: 'array', maxItems: 20, items: { type: 'object', required: ['what'], properties: { what: { type: 'string' }, due: { type: 'string', maxLength: 40 } } } }
    d.judgements.needs_action.entry.properties.summary = { type: 'string', maxLength: 200 }
    const r = exportDesign(d, { runtime, ...shipped() })
    const manifest = JSON.parse(r.files.find((f) => f.path === 'manifest.json')!.content)
    const entries = manifest.nodes.find((n: { id: string }) => n.id.endsWith('.judge')).output.properties.entries.items.properties
    expect(entries.summary.maxLength).toBe(200)
    expect(entries.items.maxItems).toBe(20)
    expect(entries.items.items.properties.due.maxLength).toBe(40)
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

describe('the report part and actions written by hand', () => {
  const digest = (): Record<string, any> =>
    JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../app-generator/test/fixtures/meeting-digest/meeting-digest.app.json'), 'utf8'))

  it.each(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const)('exports a design with a report step in %s as a code step of the shared parts', (runtime) => {
    const r = exportDesign(digest(), { runtime, ...shipped() })
    const flow = JSON.parse(r.files.find((f) => f.path === 'flows/digest.flow.json')!.content)
    expect(flow.nodes.find((n: { id: string }) => n.id === 'report').node_id).toBe('meeting-digest.report_file.digest.report')
    expect(r.files.find((f) => f.path === 'manifest.json')!.content).toContain('"meeting-digest.report_file.digest.report"')
    expect(r.files.find((f) => f.path === 'host/steps.ts')!.content).toContain('"reports"')
  })

  it('refuses a report step that names a part of another support: the catalogue says what the exporter may use', () => {
    const catalogue = loadPartCatalogue()
    const edited = JSON.parse(JSON.stringify(catalogue)) as ReturnType<typeof loadPartCatalogue>
    const part = (edited as unknown as { parts: { id: string; support: Record<string, string> }[] }).parts.find((p) => p.id === 'parts.report_file')!
    part.support.langgraph = 'missing'
    const e = refused(digest(), { runtime: 'langgraph', catalogue: edited })
    expect(e.issues[0]!.message).toContain('"parts.report_file" is not supported in langgraph (support: missing)')
  })

  it('refuses an action written by hand: an export is made from the design alone', () => {
    const d = docTriage() as Record<string, any>
    d.custom_actions = { archive: { description: 'x', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } }
    const e = refused(d, { runtime: 'langgraph', ...shipped() })
    expect(paths(e)).toEqual(['custom_actions.archive'])
    expect(e.issues[0]!.message).toContain('hand-written action')
  })
})

describe('keys only the generated project carries', () => {
  it('names the path of a folder tool and of the guard history notice', () => {
    const d = docTriage() as Record<string, any>
    d.tools = { files: { folder: { setting: 'inbox' } } }
    d.turn = { chat: { guard: { history: { action_record: { marker: '[Recorded', notice: 'removed' } } } } }
    const e = refused(d, { runtime: 'langgraph', ...shipped() })
    expect(paths(e)).toContain('tools.files.folder')
    expect(paths(e)).toContain('turn.chat.guard.history.action_record.notice')
    const folder = e.issues.find((i) => i.path === 'tools.files.folder')!
    expect(folder.message).toContain('exports do not carry it')
  })

  it('finds them on the design as written, and leaves identity.homepage and identity.legacy alone', () => {
    expect(refusedKeys({ identity: { homepage: 'https://x', legacy: {} }, tools: { a: { use: 'x' } }, turn: { t: { guard: { history: {} } } } })).toEqual([])
    expect(refusedKeys({ tools: { a: { folder: {} } } }).map((i) => i.path)).toEqual(['tools.a.folder'])
    expect(refusedKeys(null)).toEqual([])
  })
})
