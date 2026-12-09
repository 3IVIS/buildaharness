// @vitest-environment node
// The process helpers (list_processes, load_process, get_current_step, complete_step) served at POST /v1/harness/process.
// The same fixture file the Python side is checked against (fixtures/process-helpers.cases.json, captured from
// harness/process_tools.py) is run here, once on the TypeScript functions and once through the service.
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_REGISTRY, ProcessConceptNotFoundError, ProcessValueError, completeStep, createCanvasRun, getCurrentStep, listProcesses, loadProcess } from '@buildaharness/harness'
import { createRegistry } from '../../nodes/src/index'
import { createNodeService } from './service'

const SECRET = 'a-secret-for-the-process-test'
interface Case {
  name: string
  steps: [string, Record<string, string>][]
  expected: ({ ok: unknown } | { error: string; message?: string })[]
}
const CASES = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../fixtures/process-helpers.cases.json'), 'utf8')) as { cases: Case[] }).cases

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'harness-process-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** What a helper gave or raised, as the fixture writes it (a KeyError is compared by type, a ValueError by its text). */
function outcome(call: () => unknown): { ok: unknown } | { error: string; message?: string } {
  try {
    return { ok: call() }
  } catch (error) {
    if (error instanceof ProcessConceptNotFoundError) return { error: 'ProcessConceptNotFoundError' }
    if (error instanceof ProcessValueError) return { error: 'ValueError', message: error.message }
    throw error
  }
}

describe('the TypeScript helpers give what Python gave', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const run = createCanvasRun('r')
    const graph = run.taskGraph
    const drain = (): string[] => {
      const ids: string[] = []
      for (let step = getCurrentStep(graph); step !== null; step = getCurrentStep(graph)) {
        completeStep(step.id, graph)
        ids.push(step.id)
      }
      return ids
    }
    const calls: Record<string, (a: Record<string, string>) => unknown> = {
      list_processes: () => listProcesses(DEFAULT_REGISTRY),
      load_process: (a) => loadProcess(a['concept_id']!, graph),
      get_current_step: () => getCurrentStep(graph),
      complete_step: (a) => completeStep(a['step_id']!, graph),
      drain,
    }
    expect(c.steps.map(([op, args]) => outcome(() => calls[op]!(args)))).toEqual(c.expected)
  })
})

describe('POST /v1/harness/process', () => {
  const start = () => {
    const service = createNodeService({ registry: createRegistry([]), secret: SECRET, dataDir: dir, harness: {} })
    const call = async (body: unknown) => {
      const reply = await service.handle('POST', '/v1/harness/process', `Bearer ${SECRET}`, async () => JSON.stringify(body))
      return { status: reply.status, body: JSON.parse(JSON.stringify(reply.body)) as Record<string, any> }
    }
    return { call }
  }

  it.each(CASES.map((c) => [c.name, c] as const))('%s, through the service', async (name, c) => {
    const { call } = start()
    const run_id = `case-${name.replace(/[^a-z]/gi, '-')}`
    const got: unknown[] = []
    for (const [op, args] of c.steps) {
      const ask = (function_: string, extra: Record<string, unknown> = {}) => call({ protocol: 1, run_id, function: function_, ...extra })
      const one = async (function_: string, extra: Record<string, unknown> = {}) => {
        const r = await ask(function_, extra)
        if (r.status === 200) return { ok: r.body['result'] }
        if (r.body['code'] === 'unknown_concept') return { error: 'ProcessConceptNotFoundError' }
        if (r.body['code'] === 'bad_step') return { error: 'ValueError', message: r.body['message'] }
        throw new Error(`unexpected ${r.status} ${JSON.stringify(r.body)}`)
      }
      if (op === 'drain') {
        const ids: string[] = []
        for (let step = (await one('get_current_step')) as { ok: { id: string } | null }; step.ok !== null; step = (await one('get_current_step')) as { ok: { id: string } | null }) {
          await one('complete_step', { step_id: step.ok.id })
          ids.push(step.ok.id)
        }
        got.push({ ok: ids })
      } else got.push(await one(op, args))
    }
    expect(got).toEqual(c.expected)
  })

  it('keeps a run per id: a graph seeded on one run is not on another', async () => {
    const { call } = start()
    await call({ protocol: 1, run_id: 'a', function: 'load_process', concept_id: 'code_review' })
    expect((await call({ protocol: 1, run_id: 'b', function: 'get_current_step' })).body['result']).toBeNull()
    expect((await call({ protocol: 1, run_id: 'a', function: 'get_current_step' })).body['result']).not.toBeNull()
  })

  it('persists the graph in the run (a later node sees the tasks)', async () => {
    const { call } = start()
    await call({ protocol: 1, run_id: 'a', function: 'load_process', concept_id: 'code_review' })
    const state = await createNodeService({ registry: createRegistry([]), secret: SECRET, dataDir: dir, harness: {} }).handle('GET', '/v1/harness/runs/a', `Bearer ${SECRET}`, async () => '')
    expect((state.body as any).run.state.taskGraph.tasks.length).toBe(6)
  })

  it('refuses a bad request', async () => {
    const { call } = start()
    expect((await call({ protocol: 1, run_id: 'a', function: 'rm_rf' })).body['code']).toBe('unknown_function')
    expect((await call({ protocol: 1, run_id: 'a', function: 'load_process' })).status).toBe(400)
    expect((await call({ protocol: 1, run_id: 'a', function: 'complete_step', step_id: 3 })).status).toBe(400)
    expect((await call({ protocol: 1, run_id: 'a b', function: 'get_current_step' })).status).toBe(400)
    expect((await call({ protocol: 1, run_id: 'a', function: 'get_current_step', extra: 1 })).status).toBe(400)
  })

  it('lists the processes without a run', async () => {
    const r = await start().call({ protocol: 1, function: 'list_processes' })
    expect(r.status).toBe(200)
    expect((r.body['result'] as { id: string }[]).map((p) => p.id)).toEqual(['code_review', 'debug_test_failure', 'implement_feature', 'refactor_module'])
  })
})
