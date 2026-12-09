// @vitest-environment node
// The contract of /v1/harness/* (docs/node-service-harness-api.md), called as the service's handler: no network.
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ControlState, InMemoryExperienceStore, createCanvasRun, serializeCanvasRun } from '@buildaharness/harness'
import { createRegistry } from '../../nodes/src/index'
import { fileExperienceStore } from './experience-file'
import { chatCompletionClient, probeOnPath } from './harness-deps'
import type { HarnessServiceOptions } from './harness-api'
import { createNodeService } from './service'

const SECRET = 'a-secret-for-the-harness-test'
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'harness-api-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function start(harness: HarnessServiceOptions = {}, dataDir = dir) {
  const service = createNodeService({ registry: createRegistry([]), secret: SECRET, dataDir, harness })
  const call = async (method: string, path: string, body?: unknown, auth: string | null = `Bearer ${SECRET}`) => {
    const reply = await service.handle(method, path, auth ?? undefined, async () => (typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body)))
    return { status: reply.status, body: JSON.parse(JSON.stringify(reply.body)) as Record<string, any> }
  }
  const node = (run_id: string, node_type: string, extra: Record<string, unknown> = {}) => call('POST', '/v1/harness/node', { protocol: 1, run_id, node_type, ...extra })
  return { service, call, node }
}

describe('access and shape of a request', () => {
  it('refuses a caller without the secret, and says nothing else', async () => {
    const { call } = start()
    for (const [method, path] of [['GET', '/v1/health'], ['POST', '/v1/harness/node'], ['GET', '/v1/harness/runs/a']] as const) {
      const r = await call(method, path, {}, null)
      expect(r.status).toBe(401)
      expect(r.body['code']).toBe('unauthorised')
    }
    expect((await call('GET', '/v1/health', undefined, 'Bearer wrong-wrong-wrong-wrong')).status).toBe(401)
  })

  it('answers the health check with the protocol', async () => {
    expect(await start().call('GET', '/v1/health')).toEqual({ status: 200, body: { status: 'ok', protocol: 1, store: { writable: true } } })
  })

  it('reports a data directory that takes no writes as degraded (503), and leaves no probe file behind', async () => {
    const { call } = start()
    expect((await call('GET', '/v1/health')).status).toBe(200)
    expect((await readdir(dir)).filter((n) => n.startsWith('.health'))).toEqual([])
    // a file where the directory should be: nothing can be written under it
    const blocked = join(dir, 'blocked')
    await writeFile(blocked, 'x')
    const bad = await start({}, join(blocked, 'data')).call('GET', '/v1/health')
    expect(bad.status).toBe(503)
    expect(bad.body['status']).toBe('degraded')
    expect(bad.body['store']['writable']).toBe(false)
  })

  it('refuses what it cannot read', async () => {
    const { call } = start()
    expect((await call('POST', '/v1/harness/node', 'not json')).body['code']).toBe('bad_request')
    expect((await call('POST', '/v1/harness/node', [])).body['code']).toBe('bad_request')
    expect((await call('POST', '/v1/harness/node', { run_id: 'a', node_type: 'gather_evidence' })).body['code']).toBe('protocol')
    expect((await call('POST', '/v1/harness/nope', { protocol: 1 })).status).toBe(404)
    expect((await call('GET', '/v1/harness/node')).status).toBe(405)
    expect((await call('POST', '/v1/harness/runs/a', { protocol: 1 })).status).toBe(405)
  })

  it('checks every field of a node request', async () => {
    const { node } = start()
    const bad = async (extra: Record<string, unknown>, code: string, run_id = 'r1', type = 'gather_evidence') => {
      const r = await node(run_id, type, extra)
      expect([r.status, r.body['code']]).toEqual([400, code])
    }
    await bad({ surprise: 1 }, 'bad_request')
    await bad({}, 'bad_request', 'has/slash')
    await bad({}, 'bad_request', '')
    await bad({}, 'unknown_node_type', 'r1', 'harness.start')
    await bad({ config: [] }, 'bad_request')
    await bad({ flow: 'x' }, 'bad_request')
    await bad({ appends_observations: 'yes' }, 'bad_request')
    await bad({ experience_store: 'file' }, 'bad_request')
    await bad({ gate_node_id: 7 }, 'bad_request')
    expect((await node('r1', 'gather_evidence', { experience_store: 'shared', checkpointed: 1 })).body['code']).toBe('bad_request')
  })

  it('refuses a flow slice over the limit before it touches the run, and an update over it after, leaving the run as it was', async () => {
    const { node, call } = start({ maxFlowBytes: 2000 })
    const big = await node('r1', 'gather_evidence', { flow: { tool_output: 'x'.repeat(2500) } })
    expect([big.status, big.body['code']]).toEqual([413, 'flow_too_large'])
    expect((await call('GET', '/v1/harness/runs/r1')).status).toBe(404)

    await node('r2', 'gather_evidence', { flow: { tool_output: 'seen' } })
    const grown = await node('r2', 'update_world_model', { flow: { world_model_state: { pad: 'p'.repeat(1850) } } })
    expect([grown.status, grown.body['code']]).toEqual([413, 'update_too_large'])
    const run = (await call('GET', '/v1/harness/runs/r2')).body['run']
    expect(run.state.worldModel.observations).toEqual([])
    expect(run.state.evidenceStore.observations).toHaveLength(1)
  })
})

describe('run lifecycle', () => {
  it('creates a run once, on request or on its first node call', async () => {
    const { call, node } = start()
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'a' })).body).toEqual({ status: 'ok', run_id: 'a', created: true })
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'a' })).body).toEqual({ status: 'ok', run_id: 'a', created: false })
    expect((await node('b', 'gather_evidence', { flow: { tool_output: 'hi' } })).body['created']).toBe(true)
    expect((await node('b', 'gather_evidence', { flow: { tool_output: 'hi' } })).body['created']).toBe(false)
    expect((await call('GET', '/v1/harness/runs/zzz')).status).toBe(404)
  })

  it('exports a run and imports it as another service would, and refuses to overwrite without replace', async () => {
    const { call, node } = start()
    await node('a', 'gather_evidence', { flow: { tool_output: 'one' } })
    const exported = (await call('GET', '/v1/harness/runs/a')).body
    expect(exported['checkpointed']).toBe(false)
    expect(exported['run'].format).toBe(1)
    const copy = { ...exported['run'], run_id: 'copy' }
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'copy', run: copy, checkpointed: true })).body['created']).toBe(true)
    expect((await call('GET', '/v1/harness/runs/copy')).body['checkpointed']).toBe(true)
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'copy', run: copy })).status).toBe(409)
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'copy', run: copy, replace: true })).body['created']).toBe(false)
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'other', run: copy })).body['code']).toBe('bad_state')
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'x', run: { ...copy, run_id: 'x', format: 9 } })).body['code']).toBe('bad_state')
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'x', run: { ...copy, run_id: 'x', state: { strategyState: { current_strategy: 5 } } } })).body['code']).toBe('bad_state')
    expect((await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'x', run: { ...copy, run_id: 'x', experience_store: { kind: 'bogus' } } })).body['code']).toBe('bad_state')
  })

  it('deletes a run', async () => {
    const { call, node } = start()
    await node('a', 'gather_evidence')
    expect((await call('DELETE', '/v1/harness/runs/a')).body).toEqual({ status: 'ok', run_id: 'a', deleted: true })
    expect((await call('DELETE', '/v1/harness/runs/a')).body['deleted']).toBe(false)
    expect((await call('GET', '/v1/harness/runs/a')).status).toBe(404)
  })

  it('carries a run across calls and across a restart of the service', async () => {
    const first = start()
    await first.node('a', 'gather_evidence', { config: { source_tool: 'web' }, flow: { tool_output: 'one' } })
    await first.node('a', 'gather_evidence', { config: { source_tool: 'web' }, flow: { tool_output: 'two' } })
    const second = start()
    await second.node('a', 'gather_evidence', { config: { source_tool: 'web' }, flow: { tool_output: 'three' } })
    const obs = (await second.call('GET', '/v1/harness/runs/a')).body['run'].state.evidenceStore.observations
    expect(obs.map((o: { obs: string }) => o.obs)).toEqual(['one', 'two', 'three'])
  })

  it('runs calls on one run one after the other, and on others side by side', async () => {
    const { node, call } = start()
    await Promise.all(Array.from({ length: 12 }, (_, i) => node('a', 'gather_evidence', { flow: { tool_output: `o${i}` } })))
    await Promise.all(Array.from({ length: 4 }, (_, i) => node(`b${i}`, 'gather_evidence', { flow: { tool_output: 'x' } })))
    expect((await call('GET', '/v1/harness/runs/a')).body['run'].state.evidenceStore.observations).toHaveLength(12)
  })

  it('keeps the newest runs, and a checkpointed run is never pushed out', async () => {
    const { node, call } = start({ maxRuns: 3, cacheRuns: 0 })
    await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'keep', checkpointed: true })
    for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) {
      await node(id, 'gather_evidence')
      await new Promise((resolve) => setTimeout(resolve, 8))
    }
    const alive = []
    for (const id of ['keep', 'r1', 'r2', 'r3', 'r4', 'r5']) alive.push((await call('GET', `/v1/harness/runs/${id}`)).status === 200)
    expect(alive).toEqual([true, false, false, false, true, true])
    expect((await readdir(join(dir, 'runs'))).length).toBe(3)
  })

  it('logs one line per node call: run id, node type, outcome, duration, and the model used or none', async () => {
    const lines: string[] = []
    const asked: string[] = []
    const { node } = start({ log: (l) => lines.push(l), complete: async (_p, model) => (asked.push(model), '[]') })
    await node('log-1', 'gather_evidence', { flow: { tool_output: 'one' } })
    await node('log-1', 'update_world_model', { config: { integration_mode: 'infer_beliefs' }, flow: { tool_output: 'x' }, model: 'm-logged' })
    await node('log-1', 'gather_evidence', { config: { evidence_type: 'SYSTEM_ERROR', reliability_override: 'LOW' }, flow: { tool_output: 'two' } })
    const parsed = lines.map((l) => JSON.parse(l) as Record<string, any>)
    expect(parsed.map((l) => [l.event, l.run_id, l.node_type, l.outcome])).toEqual([
      ['harness_node', 'log-1', 'gather_evidence', 'ok'],
      ['harness_node', 'log-1', 'update_world_model', 'ok'],
      ['harness_node', 'log-1', 'gather_evidence', 'error'],
    ])
    expect(parsed[0]!.model).toBeNull()
    expect(asked).toEqual(['m-logged'])
    expect(parsed[1]!.model).toBe('m-logged')
    expect(typeof parsed[0]!.duration_ms).toBe('number')
    expect(lines.join('')).not.toContain(SECRET)
  })

  it('leaves a run as it was when the node fails (Python would have raised)', async () => {
    const { node, call } = start()
    await node('a', 'gather_evidence', { flow: { tool_output: 'one' } })
    const before = (await call('GET', '/v1/harness/runs/a')).body['run']
    const failed = await node('a', 'gather_evidence', { config: { evidence_type: 'SYSTEM_ERROR', reliability_override: 'LOW' }, flow: { tool_output: 'two' } })
    expect([failed.status, failed.body['code']]).toEqual([422, 'node_failed'])
    expect(failed.body['message']).toContain('SYSTEM_ERROR')
    expect((await call('GET', '/v1/harness/runs/a')).body['run']).toEqual(before)
  })
})

describe('state that is not what the strict schema knows', () => {
  it('keeps custom strategy names in a run that is read back', async () => {
    const { node, call } = start({ cacheRuns: 0 })
    const done = await node('a', 'recovery_node', { config: { strategy_order_override: ['MY_FIRST', 'DIRECT_EDIT'] }, flow: { verification_result: { failed_layers: ['x'] } } })
    expect(done.status).toBe(200)
    const strategy = (await call('GET', '/v1/harness/runs/a')).body['run'].state.strategyState
    expect(strategy).toBeDefined()
    // a second call loads the run again: with the strict schema this would be refused
    expect((await node('a', 'recovery_node', { flow: {} })).status).toBe(200)
    const imported = await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'b', run: { format: 1, run_id: 'b', state: { strategyState: { ...strategy, current_strategy: 'CUSTOM', recovery_strategy_order: ['CUSTOM'] } } } })
    expect(imported.status).toBe(200)
    expect((await call('GET', '/v1/harness/runs/b')).body['run'].state.strategyState.current_strategy).toBe('CUSTOM')
  })
})

describe('halt', () => {
  it('halts a gated call while the control state is DENY, and does not run the node', async () => {
    const { call, node } = start()
    const run = createCanvasRun('a')
    run.controlState = ControlState.fromJSON({ generation_id: 3, permission: 'DENY', execution_mode: 'RECOVERY', escalation: 'SYSTEM_BREAKING', escalation_reason: 'x', block_mask: [], notes: [], risk_estimate: 0, confidence_estimate: 1 } as never)
    run.worldModel.generation_id = 3
    await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'a', run: serializeCanvasRun(run) })
    const halted = await node('a', 'gather_evidence', { gate_node_id: 'call_model', flow: { tool_output: 'never' } })
    expect(halted.status).toBe(200)
    expect(halted.body['halt']).toEqual({ reason: 'blocked_state', missing_info: ['human clarification required'], current_task_summary: "node 'call_model' was not run: the control state is BLOCKED" })
    expect(halted.body['flow_state_update']).toEqual({})
    expect((await call('GET', '/v1/harness/runs/a')).body['run'].state.evidenceStore.observations).toEqual([])
    const gate = await call('POST', '/v1/harness/action-gate', { protocol: 1, run_id: 'a', node_id: 'call_model' })
    expect(gate.body['halt']).toEqual(halted.body['halt'])
  })

  it('does not halt a fresh run', async () => {
    const { call, node } = start()
    expect((await call('POST', '/v1/harness/action-gate', { protocol: 1, run_id: 'a', node_id: 'n' })).body['halt']).toBeNull()
    const ok = await node('a', 'gather_evidence', { gate_node_id: 'n', flow: { tool_output: 'x' } })
    expect(ok.body['halt']).toBeNull()
    expect((await call('POST', '/v1/harness/action-gate', { protocol: 1, run_id: 'a' })).status).toBe(400)
  })
})

describe('injected dependencies and their defaults', () => {
  const infer = { integration_mode: 'infer_beliefs' }
  it('infers no beliefs without a model client, as Python does when the call fails', async () => {
    const { node, call } = start()
    await node('a', 'gather_evidence', { flow: { tool_output: 'The sky is blue' } })
    const r = await node('a', 'update_world_model', { config: infer, flow: {} })
    expect(r.status).toBe(200)
    expect((await call('GET', '/v1/harness/runs/a')).body['run'].state.worldModel.beliefs).toEqual([])
  })

  it('calls the model client with the prompt and the model, and an error from it is the same failure path', async () => {
    const seen: { prompt: string; model: string }[] = []
    const { node } = start({
      complete: async (prompt, model) => {
        seen.push({ prompt, model })
        throw new Error('down')
      },
    })
    await node('a', 'gather_evidence', { flow: { tool_output: 'The sky is blue' } })
    expect((await node('a', 'update_world_model', { config: infer, model: 'm-1', flow: {} })).status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.model).toBe('m-1')
    expect(seen[0]!.prompt).toContain('The sky is blue')
  })

  it('finds no tool unless a probe is given', async () => {
    const without = start()
    await without.node('a', 'evidence_store_node')
    const manifest = (r: Record<string, any>) => Object.values(r['run'].tool_manifest.entries as Record<string, { available: boolean }>)
    expect(manifest((await without.call('GET', '/v1/harness/runs/a')).body).some((e) => e.available)).toBe(false)
    const withProbe = start({ probeTool: () => true }, await mkdtemp(join(tmpdir(), 'harness-api-')))
    await withProbe.node('a', 'evidence_store_node')
    expect(manifest((await withProbe.call('GET', '/v1/harness/runs/a')).body).every((e) => e.available)).toBe(true)
  })

  it('reports what a node warned about', async () => {
    const told: string[] = []
    const { node } = start({ warn: (m) => told.push(m) })
    const r = await node('a', 'process_concept', { config: { concept_id: 'no_such_concept' } })
    expect(r.body['warnings']).toEqual([expect.stringContaining('no_such_concept')])
    expect(told).toHaveLength(1)
  })

  it('probes PATH for a tool, and reads a model reply from an OpenAI-style endpoint', async () => {
    expect(probeOnPath('node')).toBe(true)
    expect(probeOnPath('no-such-tool-xyz')).toBe(false)
    expect(probeOnPath('../../bin/sh')).toBe(false)
    const fetcher = (async (url: string, init: RequestInit) => {
      expect(url).toBe('http://llm.test/v1/chat/completions')
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer k')
      expect(JSON.parse(init.body as string)).toMatchObject({ model: 'm', messages: [{ role: 'user', content: 'p' }] })
      return new Response(JSON.stringify({ choices: [{ message: { content: 'hello' } }] }))
    }) as unknown as typeof fetch
    expect(await chatCompletionClient('http://llm.test/v1/', 'k', fetcher)('p', 'm')).toBe('hello')
    const failing = (async () => new Response('', { status: 500 })) as unknown as typeof fetch
    await expect(chatCompletionClient('http://llm.test/v1', undefined, failing)('p', 'm')).rejects.toThrow('500')
  })

  it('sends LiteLLM request metadata that nests the generation in the flow trace, and names it when there is no trace', async () => {
    const bodies: Record<string, any>[] = []
    const fetcher = (async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }] }))
    }) as unknown as typeof fetch
    const llm = chatCompletionClient('http://llm.test/v1', 'k', fetcher)
    await llm('p', 'm', { runId: 'r1', nodeType: 'update_world_model', traceId: 'abc123', parentObservationId: 'span9' })
    await llm('p', 'm', { runId: 'r1', nodeType: 'update_world_model', traceId: 'abc123' })
    await llm('p', 'm', { runId: 'r1', nodeType: 'update_world_model' })
    await llm('p', 'm')
    expect(bodies[0]!['metadata']).toEqual({ generation_name: 'harness:update_world_model', existing_trace_id: 'abc123', parent_observation_id: 'span9', harness_run_id: 'r1' })
    expect(bodies[1]!['metadata']).not.toHaveProperty('parent_observation_id')
    expect(bodies[2]!['metadata']).toEqual({ generation_name: 'harness:update_world_model', harness_run_id: 'r1' })
    expect(bodies[3]).not.toHaveProperty('metadata')
  })

  it('hands the trace fields of a node request to the model call and the log line, and refuses a malformed one', async () => {
    const seen: unknown[] = []
    const lines: string[] = []
    const { node } = start({ log: (l) => lines.push(l), complete: async (_p, _m, meta) => (seen.push(meta), '[]') })
    const infer = { integration_mode: 'infer_beliefs' }
    await node('t1', 'gather_evidence', { flow: { tool_output: 'The sky is blue' } })
    await node('t1', 'update_world_model', { config: infer, flow: {}, trace_id: 'tr-1', parent_observation_id: 'ob-2' })
    await node('t2', 'gather_evidence', { flow: { tool_output: 'The sky is blue' } })
    await node('t2', 'update_world_model', { config: infer, flow: {} })
    expect(seen).toEqual([
      { runId: 't1', nodeType: 'update_world_model', traceId: 'tr-1', parentObservationId: 'ob-2' },
      { runId: 't2', nodeType: 'update_world_model', traceId: undefined, parentObservationId: undefined },
    ])
    expect(lines.map((l) => JSON.parse(l).trace_id)).toEqual([null, 'tr-1', null, null])
    const bad = await node('t1', 'gather_evidence', { trace_id: 'has space' })
    expect([bad.status, bad.body['code']]).toEqual([400, 'bad_request'])
  })
})

describe('the experience store', () => {
  it('is attached to a run that asks for it, as a pointer, and what it learns outlives the service', async () => {
    const a = start()
    await a.node('r', 'experience_store_node', { experience_store: 'shared', flow: {} })
    expect((await a.call('GET', '/v1/harness/runs/r')).body['run'].experience_store).toEqual({ kind: 'shared' })
    const store = a.service.harness.runs
    expect(store).toBeDefined()
    const file = join(dir, 'experience', 'store.json')
    const direct = fileExperienceStore(file)
    direct.setStrategyWeight('TRACE_EXEC:x', 0.5)
    direct.setClassPrior('x', 0.2)
    const reopened = fileExperienceStore(file)
    expect(reopened.getStrategyWeights()).toEqual({ 'TRACE_EXEC:x': 0.5 })
    expect(reopened.getClassPriors()).toEqual({ x: 0.2 })
    expect(reopened.toJSON()).toEqual(direct.toJSON())
  })

  it('is not attached unless asked for, and a run needs the service to have one', async () => {
    const { node, call } = start()
    await node('plain', 'experience_store_node')
    expect((await call('GET', '/v1/harness/runs/plain')).body['run'].experience_store).toBeNull()
    const warm = (await node('plain2', 'experience_store_node')).body['locals'].warm_start_result
    expect(warm.loaded).toBe(false)
    const withIt = (await node('shared', 'experience_store_node', { experience_store: 'shared' })).body['locals'].warm_start_result
    expect(withIt.loaded).toBe(true)
  })

  it('writes an inline store with the run', async () => {
    const { call } = start({ cacheRuns: 0 })
    const run = createCanvasRun('a')
    const mem = new InMemoryExperienceStore()
    mem.setClassPrior('c', 0.4)
    run.attachedExperienceStore = mem
    await call('POST', '/v1/harness/runs', { protocol: 1, run_id: 'a', run: serializeCanvasRun(run) })
    const back = (await call('GET', '/v1/harness/runs/a')).body['run'].experience_store
    expect(back.kind).toBe('inline')
    expect(back.data.class_priors).toEqual({ c: 0.4 })
  })
})
