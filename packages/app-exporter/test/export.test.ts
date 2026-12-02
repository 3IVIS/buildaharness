// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { writeExport, SERVICE_RUNTIMES } from '../src/index.js'
import { STEPS_LIB_SOURCE } from '../src/lib-source.generated.js'
import { docTriage, exportDesign, notes } from './designs.js'

const here = dirname(fileURLToPath(import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'bah-export-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const hasPython = spawnSync('python3', ['--version']).status === 0
const paths = (r: { files: { path: string }[] }): string[] => r.files.map((f) => f.path)
const file = (r: { files: { path: string; content: string }[] }, path: string): string => r.files.find((f) => f.path === path)!.content

describe('the export of the document app', () => {
  const doc = docTriage()

  it.each(SERVICE_RUNTIMES)('has one flow per action, and a plan and an apply flow for each decision: %s', (runtime) => {
    const r = exportDesign(doc, { runtime })
    expect(r.id).toBe('doc-triage')
    expect(r.flows.map((f) => [f.name, f.role])).toEqual([
      ['review', 'action'],
      ['list', 'action'],
      ['plan_move', 'plan'],
      ['apply_move', 'apply'],
      ['plan_undo', 'plan'],
      ['apply_undo', 'apply'],
    ])
    expect(paths(r)).toEqual(
      [
        'README.md',
        'design/doc-triage.app.json',
        'export.json',
        'host/host.ts',
        'host/steps-lib.ts',
        'host/steps.ts',
        ...r.flows.flatMap((f) => [`flows/${f.name}.flow.json`, `${runtime}/${f.name}.py`]),
        'manifest.json',
      ].sort(),
    )
  })

  it.each(SERVICE_RUNTIMES)('compiles to code that parses and holds no placeholder: %s', (runtime) => {
    const r = exportDesign(doc, { runtime })
    for (const f of r.files.filter((x) => x.path.endsWith('.py'))) {
      expect(f.content, f.path).not.toMatch(/NotImplementedError|not yet configured|stub/)
      expect(f.content, f.path).toContain('buildaharness_nodes')
      if (hasPython) {
        const out = spawnSync('python3', ['-I', '-c', 'import ast, sys; ast.parse(sys.stdin.read())'], { input: f.content, encoding: 'utf8' })
        expect(out.status, `${f.path}: ${out.stderr}`).toBe(0)
      }
    }
  })

  it('lowers judge_batch to select, a map over the batches (judge, record) and report, and never puts approval in a flow with a model', () => {
    const r = exportDesign(doc, { runtime: 'langgraph' })
    const review = JSON.parse(file(r, 'flows/review.flow.json'))
    expect(review.nodes.map((n: any) => [n.id, n.type, n.node_id ?? n.steps?.map((s: any) => s.node_id)])).toEqual([
      ['start', 'input', undefined],
      ['list', 'registered_node', 'doc-triage.docs.list'],
      ['judge', 'registered_node', 'doc-triage.needs_action.select'],
      ['judge_map', 'map_nodes', ['doc-triage.needs_action.judge', 'doc-triage.needs_action.record']],
      ['judge_report', 'registered_node', 'doc-triage.needs_action.report'],
      ['done', 'output', undefined],
    ])
    expect(review.model_defaults).toEqual({ model: 'gpt-5-mini' })
    const manifest = JSON.parse(file(r, 'manifest.json')).nodes as { id: string; kind: string; approval: string }[]
    const plan = JSON.parse(file(r, 'flows/plan_move.flow.json'))
    const apply = JSON.parse(file(r, 'flows/apply_move.flow.json'))
    const kinds = (flow: any): string[] => flow.nodes.flatMap((n: any) => (n.node_id ? [n.node_id] : n.steps?.map((s: any) => s.node_id) ?? []))
    for (const flow of [review, plan, apply]) {
      const used = kinds(flow).map((id) => manifest.find((m) => m.id === id)!)
      const needsApproval = used.some((m) => m.approval === 'required')
      const asksModel = used.some((m) => m.kind === 'model')
      expect(needsApproval && asksModel, flow.id).toBe(false)
    }
    expect(kinds(apply)).toEqual(['doc-triage.move.apply'])
    expect(manifest.find((m) => m.id === 'doc-triage.move.apply')!.approval).toBe('required')
    // the plan flow ends with the plan and its fingerprint, the apply flow takes both
    expect(plan.nodes.map((n: any) => n.id)).toContain('move_plan')
    expect(apply.nodes[0].output_schema.required).toEqual(['pendingId', 'fingerprint'])
  })

  it('writes the model node as a manifest entry the compilers read: prompt, list, entry schema, maxTokens', () => {
    const r = exportDesign(doc, { runtime: 'langgraph' })
    const judge = JSON.parse(file(r, 'manifest.json')).nodes.find((n: any) => n.id === 'doc-triage.needs_action.judge')
    expect(judge.kind).toBe('model')
    expect(judge.answer).toEqual({ system: 'system', user: 'text', list: 'judged', output: 'entries', maxTokens: 2048 })
    expect(judge.prompts.system.text).toContain('You review documents')
    expect(judge.prompts.system.text).toContain('<untrusted_external_content>')
    expect(Object.keys(judge.output.properties.entries.items.properties)).toEqual(['documentId', 'needsAction', 'reason', 'due'])
  })

  it('says what is not carried over, in the README', () => {
    const readme = file(exportDesign(doc, { runtime: 'crewai' }), 'README.md')
    expect(readme).toContain('There is no spending cap')
    expect(readme).toContain('hand edits to a generated app reach no export')
    expect(readme).toContain('DOCTRIAGE_FOLDER')
    expect(readme).toContain('approve')
  })

  it('carries the steps it was compiled against: the library text, as it stands', () => {
    const r = exportDesign(doc, { runtime: 'langgraph' })
    expect(file(r, 'host/steps-lib.ts')).toBe(readFileSync(join(here, '../src/lib/steps-lib.ts'), 'utf8'))
    expect(STEPS_LIB_SOURCE).toBe(readFileSync(join(here, '../src/lib/steps-lib.ts'), 'utf8'))
  })

  it('gives the same bytes for the same design, in any key order of the options', () => {
    const a = exportDesign(doc, { runtime: 'langgraph' })
    const b = exportDesign(structuredClone(doc), { only: ['review', 'list', 'move', 'undo'], runtime: 'langgraph' })
    expect(b.files).toEqual(a.files)
  })

  it('keeps design text out of code except as JSON', () => {
    const d = docTriage()
    d.judgements.needs_action.system = 'Say "hi"; `${process.exit(1)}` */ \\ \n</script> end'
    const r = exportDesign(d, { runtime: 'langgraph' })
    const steps = file(r, 'host/steps.ts')
    expect(steps).toContain(JSON.stringify(d.judgements.needs_action.system).slice(1, -1))
    const manifest = JSON.parse(file(r, 'manifest.json')).nodes.find((n: any) => n.id === 'doc-triage.needs_action.judge')
    expect(manifest.prompts.system.text.startsWith(d.judgements.needs_action.system)).toBe(true)
  })

  it('exports only the actions asked for, and says what is left out', () => {
    const r = exportDesign(doc, { runtime: 'langgraph', only: ['review', 'list'] })
    expect(r.flows.map((f) => f.name)).toEqual(['review', 'list'])
    expect(r.leftOut).toEqual(['move', 'undo'])
    expect(file(r, 'README.md')).toContain('Left out of this export (`--only`): `move`, `undo`.')
    expect(JSON.parse(file(r, 'export.json')).leftOut).toEqual(['move', 'undo'])
  })

  it('exports another design, with no decision and no apply flow', () => {
    const d = notes()
    d.judgements.keep_or_drop.temperature = 0
    const r = exportDesign(d, { runtime: 'microsoft_agent_framework' })
    expect(r.flows.map((f) => f.name)).toEqual(['check', 'notes'])
    expect(r.warnings.some((w) => w.includes('does not include microsoft_agent_framework'))).toBe(true)
  })
})

describe('writing an export', () => {
  const doc = docTriage()

  it('writes into a new folder, and into an empty one', async () => {
    const r = exportDesign(doc, { runtime: 'langgraph' })
    const out = join(scratch, 'new', 'deeper')
    await writeExport(r.files, out)
    expect(readdirSync(out).sort()).toEqual(['README.md', 'design', 'export.json', 'flows', 'host', 'langgraph', 'manifest.json'])
    expect(readFileSync(join(out, 'flows/review.flow.json'), 'utf8')).toBe(file(r, 'flows/review.flow.json'))
    const empty = join(scratch, 'empty')
    mkdirSync(empty)
    await writeExport(r.files, empty)
    expect(existsSync(join(empty, 'README.md'))).toBe(true)
  })

  it('never overwrites: a folder with anything in it is refused, and nothing is written', async () => {
    const r = exportDesign(doc, { runtime: 'langgraph' })
    const out = join(scratch, 'taken')
    mkdirSync(out)
    writeFileSync(join(out, 'mine.txt'), 'keep')
    await expect(writeExport(r.files, out)).rejects.toThrow(/not empty/)
    expect(readdirSync(out)).toEqual(['mine.txt'])
  })

  it('refuses a path that leaves the folder', async () => {
    await expect(writeExport([{ path: '../escape.txt', content: 'x' }], join(scratch, 'inside'))).rejects.toThrow(/leaves the output folder/)
    expect(existsSync(join(scratch, 'escape.txt'))).toBe(false)
  })
})

describe('the command line', () => {
  const cli = join(here, '../src/cli.ts')
  const tsx = join(here, '../../../node_modules/.bin/tsx')
  const designPath = join(scratch, 'doc-triage.app.json')
  writeFileSync(designPath, JSON.stringify(docTriage()))

  const run = (...args: string[]) => spawnSync(tsx, [cli, ...args], { encoding: 'utf8' })

  it('writes an export, and says how many flows', () => {
    const out = join(scratch, 'cli-out')
    const r = run(designPath, '--runtime', 'langgraph', '--out', out, '--only', 'review,list')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('doc-triage: wrote')
    expect(r.stdout).toContain('2 flows; left out: move, undo')
    expect(existsSync(join(out, 'langgraph/review.py'))).toBe(true)
  })

  it('--check writes nothing', () => {
    const r = run(designPath, '--runtime', 'crewai', '--check', '--only', 'review,list')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('the design can be exported to crewai (2 flows; left out: move, undo)')
  })

  it('exits 1 with every problem and writes nothing when the design is refused', () => {
    const bad = docTriage()
    bad.app_steps = { custom: { description: 'a step', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } }
    const badPath = join(scratch, 'bad.app.json')
    writeFileSync(badPath, JSON.stringify(bad))
    const out = join(scratch, 'bad-out')
    const r = run(badPath, '--runtime', 'langgraph', '--out', out)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('app_steps')
    expect(r.stderr).toContain('Nothing was written.')
    expect(existsSync(out)).toBe(false)
  })

  it('exits 2 when the command line is not understood', () => {
    expect(run(designPath).status).toBe(2)
    expect(run(designPath, '--runtime', 'langgraph').status).toBe(2)
    expect(run('--nonsense').status).toBe(2)
  })

  it('prints help and the version', () => {
    expect(run('--help').stdout).toContain('buildaharness-export <design.json> --runtime <name> --out <dir>')
    expect(run('--version').stdout).toMatch(/^\d+\.\d+\.\d+/)
    expect(execFileSync(tsx, [cli, '--help'], { encoding: 'utf8' })).toContain('--only')
  })
})
