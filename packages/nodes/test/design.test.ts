// @vitest-environment node
// The app design file (spec/design.ts) checked against the real part descriptions (parts.json). The document app's design
// lives with its hand-written reference app; every refusal below is one the generator design lists (section 5).
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { formatIssues, validateDesign, validateDesignShape, type DesignIssue, type PartCatalogue } from '@buildaharness/flow-spec/design'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const catalogue = JSON.parse(readFileSync(join(ROOT, 'packages/nodes/parts.json'), 'utf8')) as PartCatalogue
const design = JSON.parse(readFileSync(join(ROOT, 'packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')) as Record<string, any>

/** The design after `change`, checked; returns the problems (empty when valid). */
function check(change: (d: Record<string, any>) => void, options = {}): DesignIssue[] {
  const copy = structuredClone(design)
  change(copy)
  const result = validateDesign(copy, catalogue, options)
  return result.ok ? [] : result.issues
}

function expectIssue(issues: DesignIssue[], path: string, fragment: string): void {
  const hit = issues.find((i) => i.path === path && i.message.includes(fragment))
  expect(hit, `expected "${path}: …${fragment}…" in\n${formatIssues(issues)}`).toBeDefined()
}

const review = (d: Record<string, any>) => d.actions.review.flow
const node = (d: Record<string, any>, id: string) => review(d).nodes.find((n: { id: string }) => n.id === id)

describe('the document app design', () => {
  it('is valid', () => {
    const result = validateDesign(design, catalogue)
    expect(result.ok ? '' : formatIssues(result.issues)).toBe('')
  })

  it('accepts an if/else action', () => {
    expect(
      check((d) => {
        const f = review(d)
        f.nodes.splice(1, 0,
          { id: 'choose', type: 'condition', branches: [{ condition: { type: 'expr', expr: "$.state.again == true" }, target: 'list' }], default_target: 'list-again' },
          { id: 'list-again', type: 'registered_node', node_id: 'parts.documents', node_version: 1, config: { operation: 'listDocuments', port: 'docs' }, output_map: { documents: 'documents' } })
        f.edges = [{ type: 'direct', from: 'start', to: 'choose' }, { type: 'direct', from: 'list', to: 'judge' }, { type: 'direct', from: 'list-again', to: 'judge' }, { type: 'direct', from: 'judge', to: 'done' }]
        // `returns` names keys the second branch does not set
        d.actions.review.returns = ['status']
      }),
    ).toEqual([])
  })

  it('refuses a key the format does not have, in the design and inside a flow, with its place', () => {
    expectIssue(check((d) => { d.colour = 'red' }), '(design)', 'unknown key "colour"')
    expectIssue(check((d) => { d.settings.folder.defualt = 'x' }), 'settings.folder', 'unknown key "defualt"')
    expectIssue(check((d) => { node(d, 'judge').confg = {} }), 'actions.review.flow.nodes[2].confg', 'drops it silently')
  })

  it('reads a bad shape in words', () => {
    const result = validateDesignShape({ design_version: '0.1' })
    expect(result.ok).toBe(false)
    const issues = result.ok ? [] : result.issues
    expectIssue(issues, 'identity', 'is required')
    expectIssue(check((d) => { delete d.ports.docs.maxFileBytes }), 'ports.docs.maxFileBytes', 'is required')
    expectIssue(check((d) => { d.ports.docs.extensions = [] }), 'ports.docs.extensions', '')
    expectIssue(check((d) => { d.judgements.needs_action.entry.properties.reason.minLength = 5 }), 'judgements.needs_action.entry.properties.reason', 'unknown key "minLength"')
    expectIssue(check((d) => { d.judgements.needs_action.entry.properties.reason.maxLength = 5; d.judgements.needs_action.entry.properties.score = { type: 'number', maxLength: 2 } }), 'judgements.needs_action.entry.properties.score.maxLength', 'string')
  })
})

describe('references to the part descriptions', () => {
  it('refuses an unknown part, a wrong version, and a part that is not a step', () => {
    expectIssue(check((d) => { node(d, 'judge').node_id = 'parts.nothing' }), 'actions.review.flow.nodes[2].node_id', 'unknown part "parts.nothing"')
    expectIssue(check((d) => { node(d, 'judge').node_version = 7 }), 'actions.review.flow.nodes[2].node_version', 'version 1, not 7')
    expectIssue(check((d) => { node(d, 'judge').node_id = 'parts.approval' }), 'actions.review.flow.nodes[2].node_id', 'wiring part')
    expectIssue(check((d) => { d.decisions.move.part = 'parts.file_move@9' }), 'decisions.move.part', 'version 1, not 9')
    expectIssue(check((d) => { d.decisions.move.part = 'parts.nope' }), 'decisions.move.part', 'unknown part')
  })

  it('refuses a step that changes files: it needs a decision', () => {
    expectIssue(check((d) => { node(d, 'judge').node_id = 'parts.file_move'; node(d, 'judge').config = { operation: 'createFileMover' } }), 'actions.review.flow.nodes[2].node_id', 'through a decision')
  })

  it('refuses an operation or a config key the generator has no template for', () => {
    expectIssue(check((d) => { node(d, 'list').config.operation = 'readDocument' }), 'actions.review.flow.nodes[1].config.operation', 'must be one of listDocuments')
    expectIssue(check((d) => { node(d, 'list').config.limit = 3 }), 'actions.review.flow.nodes[1].config.limit', 'unknown config key')
    expectIssue(check((d) => { node(d, 'list').node_id = 'parts.ask_model' }), 'actions.review.flow.nodes[1].node_id', 'no code template')
  })

  it('checks wiring: unknown inputs, unwired required inputs, inputs the design supplies, types, unset state', () => {
    expectIssue(check((d) => { node(d, 'judge').input_map.colour = '$.state.documents' }), 'actions.review.flow.nodes[2].input_map.colour', 'has no input "colour"')
    expectIssue(check((d) => { delete node(d, 'judge').input_map.items }), 'actions.review.flow.nodes[2].input_map', 'required input "items"')
    expectIssue(check((d) => { node(d, 'judge').input_map.system = '$.state.documents' }), 'actions.review.flow.nodes[2].input_map.system', 'comes from the design')
    expectIssue(check((d) => { node(d, 'judge').input_map.again = '$.state.documents' }), 'actions.review.flow.nodes[2].input_map.again', 'takes a boolean')
    expectIssue(check((d) => { node(d, 'judge').input_map.items = '$.state.skippedPaths'; delete node(d, 'list').output_map.skipped }), 'actions.review.flow.nodes[2].input_map.items', 'has not been set')
    expectIssue(check((d) => { node(d, 'judge').input_map.items = 'documents' }), 'actions.review.flow.nodes[2].input_map.items', 'must read one state key')
    expectIssue(check((d) => { node(d, 'list').output_map.documents = 'again' }), 'actions.review.flow.nodes[1].output_map.documents', 'is a array')
    expectIssue(check((d) => { node(d, 'list').output_map.colour = 'documents' }), 'actions.review.flow.nodes[1].output_map.colour', 'has no output')
    expectIssue(check((d) => { node(d, 'judge').output_map.status = 'nowhere' }), 'actions.review.flow.nodes[2].output_map.status', 'not in the flow\'s state_schema')
  })

  it('never sends skipped paths to a model, and sends only documents of the judgement\'s own folder', () => {
    expectIssue(
      check((d) => { node(d, 'judge').input_map.items = '$.state.skippedPaths' }),
      'actions.review.flow.nodes[2].input_map.items',
      'never for a model',
    )
    // copied through a transform first
    expectIssue(
      check((d) => {
        const f = review(d)
        f.state_schema.properties.copy = { type: 'array' }
        f.nodes.splice(2, 0, { id: 'copy', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.skippedPaths', to: '$.state.copy' }] })
        node(d, 'judge').input_map.items = '$.state.copy'
        f.edges = [{ type: 'direct', from: 'start', to: 'list' }, { type: 'direct', from: 'list', to: 'copy' }, { type: 'direct', from: 'copy', to: 'judge' }, { type: 'direct', from: 'judge', to: 'done' }]
      }),
      'actions.review.flow.nodes[3].input_map.items',
      'never for a model',
    )
    expectIssue(
      check((d) => { d.ports.other = { kind: 'folder', root_setting: 'folder', extensions: ['.txt'], maxFileBytes: 10 }; node(d, 'list').config.port = 'other' }),
      'actions.review.flow.nodes[2].input_map.items',
      'the judgement reads "docs"',
    )
  })

  it('supplies required ports only from what a design has', () => {
    const issues = check(() => {})
    expect(issues).toEqual([])
    const broken = structuredClone(catalogue)
    broken.parts.find((p) => p.id === 'parts.documents')!.ports.push({ name: 'clock', type: 'Clock', required: true })
    const result = validateDesign(design, broken)
    expect(result.ok).toBe(false)
    expectIssue(result.ok ? [] : result.issues, 'actions.review.flow.nodes[1].node_id', 'port "clock" (Clock), which a design cannot provide')
  })
})

describe('what the generator refuses', () => {
  it('node types and shapes outside straight-line and if/else', () => {
    expectIssue(check((d) => { node(d, 'judge').type = 'llm_call' }), 'actions.review.flow.nodes[2].type', 'not supported in an app design')
    expectIssue(check((d) => { node(d, 'judge').type = 'tool_invoke'; node(d, 'judge').tool_id = 'x' }), 'actions.review.flow.nodes[2].type', 'not supported')
    expectIssue(check((d) => { review(d).edges.push({ type: 'direct', from: 'judge', to: 'list' }) }), 'actions.review.flow.edges', 'exactly one edge')
    expectIssue(check((d) => { review(d).edges[2] = { type: 'direct', from: 'judge', to: 'judge' } }), 'actions.review.flow.edges', '')
    expectIssue(check((d) => { review(d).edges[1] = { type: 'conditional', from: 'list', branches: [], default_target: 'judge' } }), 'actions.review.flow.edges[1].type', 'use a condition node')
    expectIssue(check((d) => { review(d).tools = { x: { tool_ref: './x.ts' } } }), 'actions.review.flow.tools', 'does not use tools')
    expectIssue(check((d) => { review(d).id = 'other' }), 'actions.review.flow.id', 'must be "review"')
  })

  it('a loop, a node nobody reaches, and conditions that are not simple', () => {
    expectIssue(check((d) => {
      const f = review(d)
      f.nodes.splice(1, 0, { id: 'again', type: 'condition', branches: [{ condition: { type: 'expr', expr: '$.state.again == true' }, target: 'start' }], default_target: 'list' })
      f.edges = [{ type: 'direct', from: 'start', to: 'again' }, { type: 'direct', from: 'list', to: 'judge' }, { type: 'direct', from: 'judge', to: 'done' }]
    }), 'actions.review.flow.edges', 'loops back')
    expectIssue(check((d) => { review(d).nodes.push({ id: 'stray', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.again', to: '$.state.again' }] }); review(d).edges.push({ type: 'direct', from: 'stray', to: 'done' }) }), 'actions.review.flow.nodes', 'cannot be reached')
    const withCondition = (expr: string, type = 'expr') => (d: Record<string, any>) => {
      const f = review(d)
      f.nodes.splice(1, 0, { id: 'choose', type: 'condition', branches: [{ condition: type === 'expr' ? { type, expr } : { type, fn_ref: './x.ts' }, target: 'list' }], default_target: 'list' })
      f.edges[0] = { type: 'direct', from: 'start', to: 'choose' }
    }
    expectIssue(check(withCondition('$.state.documents.length > 3')), 'actions.review.flow.nodes[1].branches[0].condition.expr', 'not a simple comparison')
    expectIssue(check(withCondition('', 'fn_ref')), 'actions.review.flow.nodes[1].branches[0].condition', 'simple comparison')
    expectIssue(check((d) => { withCondition("$.state.nothing == 1")(d) }), 'actions.review.flow.nodes[1].branches[0].condition.expr', '"nothing" is not in the flow\'s state_schema')
  })

  it('a transform in code, and a result that is not set', () => {
    expectIssue(check((d) => {
      const f = review(d)
      f.nodes.splice(2, 0, { id: 'code', type: 'transform', mode: 'fn_ref', fn_ref: './x.ts' })
      f.edges = [{ type: 'direct', from: 'start', to: 'list' }, { type: 'direct', from: 'list', to: 'code' }, { type: 'direct', from: 'code', to: 'judge' }, { type: 'direct', from: 'judge', to: 'done' }]
    }), 'actions.review.flow.nodes[2].mode', 'only in "mapping" mode')
    expectIssue(check((d) => { d.actions.review.returns = ['written', 'nothing'] }), 'actions.review.returns', '"nothing" is not in the flow')
    expectIssue(check((d) => { delete node(d, 'judge').output_map.written }), 'actions.review.returns', '"written" is not set on every path')
  })

  it('references to undeclared ports, records, judgements and settings', () => {
    expectIssue(check((d) => { node(d, 'list').config.port = 'nowhere' }), 'actions.review.flow.nodes[1].config.port', 'not a folder port')
    expectIssue(check((d) => { node(d, 'judge').config.judgement = 'nowhere' }), 'actions.review.flow.nodes[2].config.judgement', 'not in judgements')
    expectIssue(check((d) => { d.judgements.needs_action.records = 'nowhere' }), 'judgements.needs_action.records', 'not in records')
    expectIssue(check((d) => { d.judgements.needs_action.source.port = 'nowhere' }), 'judgements.needs_action.source.port', 'not a folder port')
    expectIssue(check((d) => { d.ports.docs.root_setting = 'nowhere' }), 'ports.docs.root_setting', 'not a setting')
    expectIssue(check((d) => { d.model.cap_setting = 'nowhere' }), 'model.cap_setting', 'not a setting')
    expectIssue(check((d) => { d.actions.move.decision = 'nowhere' }), 'actions.move.decision', 'not in decisions')
    expectIssue(check((d) => { d.ports.docs.extractors = ['word'] }), 'ports.docs.extractors', 'not an extractor port')
  })

  it('model calls with no cap, a records store that does not persist', () => {
    expectIssue(check((d) => { delete d.model }), 'model', 'no `model` with a spending cap')
    expectIssue(check((d) => { d.settings.capUsd.type = 'number' }), 'model.cap_setting', 'must be a positive setting')
    expectIssue(check((d) => { d.settings.backend.choices = ['anthropic'] }), 'model.backend_setting', 'must be the model\'s backends')
    expectIssue(check((d) => { d.model.key_setting = 'folder' }), 'model.key_setting', 'secret: true')
    expectIssue(check((d) => { d.records.judged.persist = false }), 'records.judged.persist', 'persist: true')
  })

  it('secrets in a design', () => {
    expectIssue(check((d) => { d.settings.apiKey.default = 'whatever' }), 'settings.apiKey.default', 'a secret setting has no default')
    expectIssue(check((d) => { d.judgements.needs_action.system += ' key sk-ant-abcdefghijklmnopqrstuvwxyz0123' }), 'judgements.needs_action.system', 'looks like a secret value')
    expectIssue(check((d) => { d.settings.folder.env = 'FOLDER' }), 'settings.folder.env', 'must start with DOCTRIAGE_')
  })

  it('a judgement whose entry cannot say which document it is about', () => {
    expectIssue(check((d) => { d.judgements.needs_action.id_field = 'missing' }), 'judgements.needs_action.id_field', 'not a property')
    expectIssue(check((d) => { d.judgements.needs_action.entry.required = ['needsAction'] }), 'judgements.needs_action.entry.required', 'must list "documentId"')
    expectIssue(check((d) => { d.judgements.needs_action.entry.properties.documentId.type = 'number' }), 'judgements.needs_action.id_field', 'must be a string')
  })

  it('a move with no undo, a text fingerprint over Word files, a plan that reads nothing, a destination that escapes', () => {
    expectIssue(check((d) => { delete d.decisions.undo }), 'decisions.move', 'nothing undoes it')
    expect(check((d) => { delete d.decisions.undo; delete d.actions.undo; d.decisions.move.irreversible = true })).toEqual([])
    expectIssue(check((d) => {
      d.ports.word = { kind: 'extractor', extension: '.docx', format: 'word' }
      d.ports.docs.extractors = ['word']
    }), 'decisions.move.fingerprint', 'Use "bytes"')
    expect(check((d) => {
      d.ports.word = { kind: 'extractor', extension: '.docx', format: 'word' }
      d.ports.docs.extractors = ['word']
      d.decisions.move.fingerprint = 'bytes'
    })).toEqual([])
    expectIssue(check((d) => { d.decisions.move.plan.where.field = 'colour' }), 'decisions.move.plan.where.field', 'not a property')
    expectIssue(check((d) => { d.decisions.move.plan.where.equals = 'yes' }), 'decisions.move.plan.where.equals', 'is a boolean')
    for (const to of ['../out/{id}', '/abs/{id}', '.hidden/{id}', 'a\\b/{id}', 'needs-action', '{id}', 'node_modules/{id}']) {
      const issues = check((d) => { d.decisions.move.plan.to = to })
      expect(issues.some((i) => i.path === 'decisions.move.plan.to'), `"${to}" should be refused:\n${formatIssues(issues)}`).toBe(true)
    }
    expectIssue(check((d) => { d.decisions.move.plan.to = 'elsewhere/{id}' }), 'decisions.move.plan.to', 'must be in the skipFolders')
    expectIssue(check((d) => { d.decisions.undo.of = 'nowhere' }), 'decisions.undo.of', 'not a decision')
    expectIssue(check((d) => { d.actions.move.flow.nodes.splice(1, 1); d.actions.move.flow.edges = [{ type: 'direct', from: 'start', to: 'done' }] }), 'actions.move.decision', 'is not set on every path')
  })

  it('names that collide, or are reserved', () => {
    expectIssue(check((d) => { d.judgements.needsAction = structuredClone(d.judgements.needs_action) }), 'judgements.needsAction', 'collides with "needs_action"')
    expectIssue(check((d) => { d.actions.config = d.actions.list; d.actions.config.flow.id = 'config' }), 'actions.config', 'a command the app already has')
    expectIssue(check((d) => { d.settings.constructor = { type: 'string' } }), 'settings.constructor', 'reserved word')
    expect(validateDesignShape({ ...design, actions: { '../x': design.actions.list } }).ok).toBe(false)
  })

  it('a hand-written step: allowed in the app, refused by exports', () => {
    const withStep = (d: Record<string, any>) => {
      d.app_steps = { tidy: { description: 'Tidy names', input: { type: 'object', properties: { text: { type: 'string' } } }, output: { type: 'object', properties: { text: { type: 'string' } } } } }
    }
    expect(check(withStep)).toEqual([])
    expectIssue(check(withStep, { exportTo: ['langgraph'] }), 'app_steps', 'exports refuse a hand-written step')
    expectIssue(check((d) => { withStep(d); node(d, 'list').node_id = 'app.nothing' }), 'actions.review.flow.nodes[1].node_id', 'declare "nothing" in app_steps')
  })

  it('exports only where every part is supported', () => {
    // every part of the design has its cases in every framework (partial): nothing is refused
    for (const runtime of ['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework']) expect(check(() => {}, { exportTo: [runtime] })).toEqual([])
    // a part that is missing in a framework is refused there, at the decision that uses it; the actions with parts that have cases are not
    const without = structuredClone(catalogue)
    for (const p of without.parts) if (p.id === 'parts.file_move') p.support = { ...p.support, mastra: 'missing' }
    const issues = validateDesign(design, without, { exportTo: ['mastra'] })
    expect(issues.ok).toBe(false)
    if (!issues.ok) {
      expectIssue(issues.issues, 'decisions.move.part', 'is not supported in mastra (support: missing)')
      expect(issues.issues.some((i) => i.path.startsWith('actions.'))).toBe(false)
    }
    const supported = structuredClone(catalogue)
    for (const p of supported.parts) p.support = { mastra: 'partial' }
    expect(validateDesign(design, supported, { exportTo: ['mastra'] }).ok).toBe(true)
  })
})
