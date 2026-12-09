// @vitest-environment node
// The service over real HTTP: what it refuses, and that an approval lets exactly one run of exactly that step happen.
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createRegistry, defineNode, type NodeDeclaration } from '../../nodes/src/index'
import { approvalStore } from './approvals'
import { listen, MAX_BODY_BYTES } from './service'

const support = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' } as const
const base: Omit<NodeDeclaration, 'id'> = {
  version: 1,
  description: 'test node',
  kind: 'code',
  effects: { level: 'reversible', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 0, timeMs: 1000 },
  events: [],
  support: { ...support },
}

let runs = 0
const counter = (id: string, approval: 'none' | 'required') =>
  defineNode({
    ...base,
    id,
    approval,
    input: z.object({ name: z.string() }),
    output: z.object({ total: z.number() }),
    failure: 'closed',
    ports: ['storage'],
    run: async (_input, { ports }) => {
      runs++
      const total = Number((await ports.storage.get('total')) ?? 0) + 1
      await new Promise((resolve) => setTimeout(resolve, 5))
      await ports.storage.set('total', total)
      return { total }
    },
  })

const asksModel = defineNode({
  ...base,
  id: 'test.model',
  kind: 'model',
  effects: { level: 'none', network: [], storage: [] },
  budget: { modelCalls: 1, timeMs: 1000 },
  prompts: { system: { version: 1, text: 'x', slots: [] } },
  input: z.object({}),
  output: z.object({}),
  failure: 'closed',
  ports: ['model'],
  run: async () => ({}),
})

const registry = createRegistry([counter('test.counter', 'none'), counter('test.guarded', 'required'), asksModel])
const SECRET = 'a-secret-for-this-test'

let dataDir: string
let server: Server
let url: string

beforeEach(async () => {
  runs = 0
  dataDir = await mkdtemp(join(tmpdir(), 'node-service-'))
  ;({ server, url } = await listen({ registry, secret: SECRET, dataDir }))
})
afterEach(async () => {
  server.close()
  await rm(dataDir, { recursive: true, force: true })
})

const request = (over: Record<string, unknown> = {}) => ({
  protocol: 1,
  node: 'test.counter',
  version: 1,
  input: { name: 'ada' },
  run_id: 'run-1',
  step: 'count',
  ...over,
})

async function post(body: unknown, { secret = SECRET, path = '/v1/run', method = 'POST' } = {}) {
  const response = await fetch(url + path, {
    method,
    headers: { Authorization: `Bearer ${secret}` },
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

describe('what the service refuses', () => {
  it('a wrong or missing secret, whatever is asked for', async () => {
    for (const secret of ['', 'wrong', `${SECRET}x`]) {
      expect((await post(request(), { secret })).status).toBe(401)
      expect((await post(request({ node: 'nothing' }), { secret, path: '/other' })).status).toBe(401)
    }
    expect((await fetch(`${url}/v1/run`, { method: 'POST', body: JSON.stringify(request()) })).status).toBe(401)
    expect(runs).toBe(0)
  })

  it.each([
    ['an unknown node', request({ node: 'test.nothing' }), 404, 'unknown_node'],
    ['an unknown version', request({ version: 2 }), 404, 'unknown_node'],
    ['a name from an object prototype', request({ node: 'constructor' }), 404, 'unknown_node'],
    ['a field it does not know', request({ function: 'os.system' }), 400, 'bad_request'],
    ['another protocol', request({ protocol: 2 }), 400, 'protocol'],
    ['a body that is not JSON', '{', 400, 'bad_request'],
    ['a body that is not an object', '[]', 400, 'bad_request'],
    ['a missing step', request({ step: undefined }), 400, 'bad_request'],
    ['input the node does not declare', request({ input: { name: 1 } }), 400, 'input'],
    ['a model node', request({ node: 'test.model', input: {} }), 400, 'not_a_code_node'],
  ])('%s', async (_what, body, status, code) => {
    const reply = await post(body)
    expect([reply.status, reply.body.code]).toEqual([status, code])
    expect(runs).toBe(0)
  })

  it('an oversized body', async () => {
    const reply = await post(request({ input: { name: 'x'.repeat(MAX_BODY_BYTES) } }))
    expect(reply.status).toBe(413)
    expect(runs).toBe(0)
  })

  it('any other path or method', async () => {
    expect((await post(request(), { path: '/v1/approve' })).status).toBe(404)
    expect((await post(undefined, { method: 'GET' })).status).toBe(404)
  })

  it('to start on an address others can reach unless told to, or with a short secret', async () => {
    await expect(listen({ registry, secret: SECRET, dataDir }, { host: '0.0.0.0' })).rejects.toThrow('--allow-remote')
    await expect(listen({ registry, secret: 'short', dataDir })).rejects.toThrow('secret')
  })
})

describe('running nodes', () => {
  it('keeps a node’s storage between calls, one call at a time', async () => {
    const replies = await Promise.all([1, 2, 3, 4].map(() => post(request())))
    expect(replies.map((r) => r.body.output.total).sort()).toEqual([1, 2, 3, 4])
  })

  it('keeps what it stores to its owner', async () => {
    await post(request())
    const [node] = await readdir(join(dataDir, 'nodes'))
    const dir = join(dataDir, 'nodes', node!)
    const [file] = await readdir(dir)
    expect((await stat(join(dir, file!))).mode & 0o077).toBe(0)
  })
})

describe('approval', () => {
  const guarded = (over: Record<string, unknown> = {}) => post(request({ node: 'test.guarded', ...over }))
  const operator = () => approvalStore(join(dataDir, 'approvals'))

  it('lets exactly one run of that step happen, even when asked for it twice at once', async () => {
    const first = await guarded()
    expect(first.body.status).toBe('approval_required')
    expect(runs).toBe(0)
    await operator().decide(first.body.approval_id, true)

    const both = await Promise.all([guarded(), guarded()])
    expect(both.map((r) => r.body.status).sort()).toEqual(['approval_required', 'ok'])
    expect(runs).toBe(1)
  })

  it.each([
    ['another input', { input: { name: 'eve' } }],
    ['another run', { run_id: 'run-2' }],
    ['another step', { step: 'other' }],
    ['other settings', { config: { x: 1 } }],
  ])('is not carried over to %s', async (_what, over) => {
    const first = await guarded()
    await operator().decide(first.body.approval_id, true)
    const other = await guarded(over)
    expect(other.body.status).toBe('approval_required')
    expect(other.body.approval_id).not.toBe(first.body.approval_id)
    expect(runs).toBe(0)
  })

  it('once denied stays denied', async () => {
    const first = await guarded()
    await operator().decide(first.body.approval_id, false)
    for (let i = 0; i < 2; i++) expect((await guarded()).status).toBe(403)
    expect(runs).toBe(0)
  })

  it('cannot be given for an id nobody asked about, or one that is a path', async () => {
    await expect(operator().decide('0'.repeat(64), true)).rejects.toThrow('no approval')
    await expect(operator().decide('../x', true)).rejects.toThrow('not an approval id')
  })
})

describe('operating the service', () => {
  it('answers 504 when a request takes longer than the limit, and a quick one still works', async () => {
    const slow = defineNode({
      ...base,
      id: 'test.slow',
      input: z.object({}),
      output: z.object({}),
      failure: 'closed',
      ports: [],
      run: async () => {
        await new Promise((resolve) => setTimeout(resolve, 400))
        return {}
      },
    })
    const timed = await listen({ registry: createRegistry([slow, counter('test.counter', 'none')]), secret: SECRET, dataDir, requestTimeoutMs: 100 })
    try {
      const call = async (body: unknown) => {
        const r = await fetch(`${timed.url}/v1/run`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: JSON.stringify(body) })
        return { status: r.status, body: (await r.json()) as Record<string, any> }
      }
      const late = await call(request({ node: 'test.slow', input: {} }))
      expect([late.status, late.body['code']]).toEqual([504, 'timeout'])
      expect((await call(request())).status).toBe(200)
    } finally {
      await timed.drain(1000)
    }
  })

  it('drains: finishes the call in progress, writes its result, then stops taking connections', async () => {
    const slow = defineNode({
      ...base,
      id: 'test.slow',
      input: z.object({}),
      output: z.object({ done: z.boolean() }),
      failure: 'closed',
      ports: [],
      run: async () => {
        await new Promise((resolve) => setTimeout(resolve, 200))
        return { done: true }
      },
    })
    const stopping = await listen({ registry: createRegistry([slow]), secret: SECRET, dataDir })
    const inProgress = fetch(`${stopping.url}/v1/run`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: JSON.stringify(request({ node: 'test.slow', input: {} })) })
    await new Promise((resolve) => setTimeout(resolve, 50))
    const drained = stopping.drain(5000)
    const reply = await inProgress
    expect(reply.status).toBe(200)
    expect(((await reply.json()) as Record<string, any>)['output']).toEqual({ done: true })
    await drained
    await expect(fetch(`${stopping.url}/v1/health`, { headers: { Authorization: `Bearer ${SECRET}` } })).rejects.toThrow()
  })

  it('gives up waiting after the grace period', async () => {
    const hung = defineNode({
      ...base,
      id: 'test.hung',
      input: z.object({}),
      output: z.object({}),
      failure: 'closed',
      ports: [],
      run: () => new Promise<Record<string, never>>(() => {}),
    })
    const stopping = await listen({ registry: createRegistry([hung]), secret: SECRET, dataDir })
    void fetch(`${stopping.url}/v1/run`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: JSON.stringify(request({ node: 'test.hung', input: {} })) }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 50))
    const started = Date.now()
    await stopping.drain(150)
    expect(Date.now() - started).toBeLessThan(2000)
  })
})
