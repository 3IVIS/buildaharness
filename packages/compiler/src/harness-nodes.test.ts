// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as h from './harness-nodes'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')
interface Case { type: string; config: Record<string, unknown>; args: string[]; model: string | null; code: string }
const cases: Case[] = JSON.parse(readFileSync(join(ROOT, 'packages/compiler/fixtures/golden/harness-nodes.json'), 'utf8'))

const compilers: Record<string, (node: Record<string, unknown>, ...args: string[]) => string> = {
  gather_evidence: h.gatherEvidence,
  apply_tool_reliability: h.applyToolReliability,
  update_world_model: h.updateWorldModel,
  world_model: h.worldModelNode,
  hypothesis_set: h.hypothesisSet,
  control_state: h.controlState,
  task_graph_node: h.taskGraph,
  verification_gate: h.verificationGate,
  recovery_node: h.recovery,
  evidence_store_node: h.evidenceStore,
  experience_store_node: h.experienceStore,
  reviewer_pass: h.reviewerPass,
  process_concept: h.processConcept,
}

describe('harness node code equals the Python compilers', () => {
  it.each(cases.map((c, i) => ({ ...c, name: `${c.type} #${i}` })))('$name', ({ type, config, args, model, code }) => {
    const extra = model ? [model] : []
    expect(compilers[type]!({ harness_config: config }, ...args, ...extra)).toBe(code)
  })
})
