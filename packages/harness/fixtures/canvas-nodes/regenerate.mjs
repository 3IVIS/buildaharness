#!/usr/bin/env node
// Regenerates canvas-nodes.json: the Python behaviour of the 13 harness canvas nodes (and the action gate), captured
// by running the Python text the compiler writes for each node on Python harness state.
//
//   node packages/harness/fixtures/canvas-nodes/regenerate.mjs          # run Python, rewrite canvas-nodes.json
//   node packages/harness/fixtures/canvas-nodes/regenerate.mjs --check  # no Python: only check the Python text is unchanged
//
// Needs: packages/compiler built (dist/), and for the first form Python 3.12 with adapter/ importable (it is
// put on PYTHONPATH here). Nothing else needs Python: canvas-nodes.test.ts reads the committed JSON.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CASES } from './cases.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../../..')
const compiler = join(root, 'packages/compiler/dist')
const h = await import(join(compiler, 'harness-nodes.js'))
const w = await import(join(compiler, 'harness-wiring.js'))
const { repr } = await import(join(compiler, 'python.js'))

// the same table as HARNESS_COMPILERS in packages/compiler/src/langgraph.ts (the node's own code)
const CORE = {
  gather_evidence: (n) => h.gatherEvidence(n, 'evidence_store'),
  apply_tool_reliability: (n) => h.applyToolReliability(n, 'evidence_store', 'diagnostics'),
  update_world_model: (n, model) => h.updateWorldModel(n, 'world_model', 'evidence_store', model),
  world_model: (n) => h.worldModelNode(n, 'world_model'),
  hypothesis_set: (n) => h.hypothesisSet(n, 'world_model', 'evidence_store', 'hypothesis_set'),
  control_state: (n) => h.controlState(n, 'diagnostics', 'world_model'),
  task_graph_node: (n) => h.taskGraph(n, 'task_graph'),
  verification_gate: (n) => w.verificationGate(n),
  recovery_node: (n) => h.recovery(n, 'strategy_state'),
  evidence_store_node: (n) => h.evidenceStore(n, 'evidence_store', 'tool_manifest'),
  experience_store_node: (n) => h.experienceStore(n, '_harness_state.experience_store', 'strategy_state'),
  reviewer_pass: (n) => w.reviewerPass(n),
  process_concept: (n) => h.processConcept(n, '_harness_state'),
}
const LOCALS = {
  world_model: ['wm_snapshot'], hypothesis_set: ['hypothesis_result'], control_state: ['control_state'],
  task_graph_node: ['task_graph_result'], verification_gate: ['verify_result'], experience_store_node: ['warm_start_result'],
  reviewer_pass: ['reviewer_result'],
}
// the harness structures a node reads or writes: what a case starts from and what is compared afterwards
const STATE = {
  gather_evidence: ['evidence_store'],
  apply_tool_reliability: ['evidence_store', 'diagnostics'],
  update_world_model: ['world_model', 'evidence_store', 'diagnostics'],
  world_model: ['world_model'],
  hypothesis_set: ['hypothesis_set', 'world_model', 'evidence_store'],
  control_state: ['control_state', 'diagnostics', 'world_model', 'failure_diagnostics', 'pending_reviewer_verdict'],
  task_graph_node: ['task_graph'],
  verification_gate: ['world_model', 'evidence_store', 'strategy_state'],
  recovery_node: ['strategy_state'],
  evidence_store_node: ['evidence_store', 'tool_manifest'],
  experience_store_node: ['strategy_state'],
  reviewer_pass: ['world_model', 'hypothesis_set', 'task_graph', 'diagnostics', 'failure_diagnostics', 'evidence_store', 'pending_reviewer_verdict'],
  process_concept: ['task_graph', 'process_concept_id'],
  action_gate: ['control_state', 'world_model', 'diagnostics', 'failure_diagnostics'],
}
const INPUT_KEY = 'input'
const ACTION_GATE = w.actionGate('state: dict, node_id: str', "harness_state(state.get('_harness_run', ''))")

const sha = (text) => createHash('sha256').update(text).digest('hex')
const prepared = CASES.map((c) => {
  const kind = c.kind ?? 'node'
  const model = c.model ?? 'gpt-4o-mini'
  const appends = c.appends ?? true
  let code
  if (kind === 'node') {
    const node = { id: 'n1', type: c.type, harness_config: c.config }
    code = w.harnessBody(node, { core: CORE[c.type](node, model), inputKey: INPUT_KEY, appends, repr })
  } else code = ACTION_GATE
  return { ...c, kind, model, appends, code, state_names: STATE[c.type], locals: LOCALS[c.type] ?? [] }
})

if (process.argv.includes('--check')) {
  const old = JSON.parse(readFileSync(join(here, 'canvas-nodes.json'), 'utf8'))
  const stale = prepared.filter((c) => old.cases.find((o) => o.name === c.name)?.code_sha256 !== sha(c.code)).map((c) => c.name)
  if (stale.length || old.cases.length !== prepared.length) {
    console.error(`canvas-nodes.json is out of date: ${stale.length} case(s) have other Python text, ${old.cases.length} vs ${prepared.length} cases`)
    process.exit(1)
  }
  console.log(`canvas-nodes.json matches the Python text of ${prepared.length} cases`)
  process.exit(0)
}

const dir = mkdtempSync(join(tmpdir(), 'canvas-nodes-'))
writeFileSync(join(dir, 'in.json'), JSON.stringify(prepared))
const run = spawnSync('python3', [join(here, 'run_py_canvas_nodes.py'), join(dir, 'in.json'), join(dir, 'out.json')], {
  env: { ...process.env, PYTHONPATH: join(root, 'adapter'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: 'inherit',
})
if (run.status !== 0) process.exit(run.status ?? 1)
const results = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'))
const cases = prepared.map((c) => ({
  name: c.name, type: c.type, kind: c.kind, config: c.config, flow: c.flow, appends: c.appends, model: c.model,
  ...(c.llm !== undefined ? { llm: c.llm } : {}), ...(c.tools_found ? { tools_found: c.tools_found } : {}), ...(c.node_id ? { node_id: c.node_id } : {}),
  init: c.init, state_names: c.state_names, locals: c.locals, code_sha256: sha(c.code), expected: results[c.name],
}))
writeFileSync(join(here, 'canvas-nodes.json'), `{"generated_by": "packages/harness/fixtures/canvas-nodes/regenerate.mjs (Python behaviour of the harness canvas nodes)", "cases": [\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`)
console.log(`wrote ${cases.length} cases`)
