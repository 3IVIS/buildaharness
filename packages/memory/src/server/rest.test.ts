// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { createMemory, InMemoryStore } from '../index.js'
import { createHandler, serve } from './rest.js'
import { issueToken, type StoredToken } from './tokens.js'

const app = issueToken({ kind: 'host', users: ['alice'] })
const other = issueToken({ kind: 'host', users: ['bob'] })
const bot = issueToken({ kind: 'agent', users: ['alice'], agentId: 'bot' })
const tokens: StoredToken[] = [app.stored, other.stored, bot.stored]

async function setup() {
  const memory = createMemory({ store: new InMemoryStore() })
  const handle = createHandler(memory, () => tokens)
  const call = (token: string, method: string, url: string, body?: unknown) => handle({ method, url, body, authorization: `Bearer ${token}` })
  const said = await call(app.token, 'POST', '/v1/memories', { userId: 'alice', runId: 'c1', text: 'I live in Gdansk', facts: [{ claim: 'lives in Gdansk' }] })
  const id = (said.body as { results: { id: string }[] }).results[0]!.id
  return { memory, call, id }
}

describe('a token reaches only its users', () => {
  const routes = (id: string, userId: string): [string, string, unknown?][] => [
    ['POST', '/v1/memories', { userId, text: 'x' }],
    ['POST', '/v1/memories/search', { filters: { userId }, query: 'Gdansk' }],
    ['POST', '/v1/context', { filters: { userId }, query: 'Gdansk' }],
    ['GET', `/v1/memories?userId=${userId}`],
    ['GET', `/v1/memories/${id}?userId=${userId}`],
    ['GET', `/v1/memories/${id}/why?userId=${userId}`],
    ['GET', `/v1/memories/${id}/history?userId=${userId}`],
    ['PATCH', `/v1/memories/${id}?userId=${userId}`, { memory: 'y' }],
    ['DELETE', `/v1/memories/${id}?userId=${userId}`],
    ['POST', '/v1/actions', { userId, action: { tool: 't', summary: 's', outcome: 'succeeded', observedBy: 'runtime' } }],
    ['GET', `/v1/actions?userId=${userId}`],
    ['GET', `/v1/timeline?userId=${userId}`],
    ['GET', `/v1/record?userId=${userId}`],
    ['GET', `/v1/pending?userId=${userId}`],
    ['POST', `/v1/pending/${id}/confirm`, { userId }],
    ['POST', '/v1/conversations/c1/end', { userId }],
    ['POST', '/v1/forget', { userId, topic: 'Gdansk', dryRun: false }],
    ['POST', '/v1/questions', { userId, topic: 'Gdansk' }],
    ['POST', `/v1/questions/${id}/answer`, { userId, reply: 'yes' }],
    ['POST', '/v1/undo', { userId, seq: 1 }],
    ['GET', `/v1/export?userId=${userId}`],
  ]

  it('on every route, whether it names the other user or the other user\u2019s id', async () => {
    const { call, id, memory } = await setup()
    for (const [method, url, body] of routes(id, 'alice')) {
      expect((await call(other.token, method, url, body)).status, `${method} ${url}`).toBe(403)
    }
    // Under his own name, her id is nothing.
    for (const [method, url, body] of routes(id, 'bob').filter(([, u]) => u.includes(id))) {
      const answer = await call(other.token, method, url, body)
      expect(answer.status, `${method} ${url}`).toBe(404)
      expect(JSON.stringify(answer.body)).not.toContain('Gdansk')
    }
    expect((await memory.getAll({ filters: { userId: 'alice' } })).results.map((m) => m.memory)).toEqual(['lives in Gdansk'])
  })

  it('refuses no token, a wrong one, two users at once and no user', async () => {
    const { call } = await setup()
    expect((await call('nope', 'GET', '/v1/memories?userId=alice')).status).toBe(401)
    expect((await call(app.token, 'POST', '/v1/memories/search', { userId: 'alice', filters: { userId: 'bob' } })).status).toBe(400)
    expect((await call(app.token, 'GET', '/v1/memories')).status).toBe(400)
    expect((await call(app.token, 'GET', '/v1/nothing?userId=alice')).status).toBe(404)
  })

  it('an agent token cannot act for the person or as another agent', async () => {
    const { call, id, memory } = await setup()
    for (const [method, url, body] of routes(id, 'alice')) {
      const hostOnly = method === 'PATCH' || method === 'DELETE' || (method === 'POST' && /actions|pending|conversations|undo|forget|questions/.test(url)) || /pending|export/.test(url)
      if (hostOnly) expect((await call(bot.token, method, url, body)).status, `${method} ${url}`).toBe(403)
    }
    const added = await call(bot.token, 'POST', '/v1/memories', { userId: 'alice', agentId: 'someone-else', text: 'loves cigars', messages: [{ role: 'user', content: 'I love cigars' }], facts: [{ claim: 'loves cigars' }] })
    const [proposed] = (added.body as { results: { status: string; origin: string; scope: { agentId: string } }[] }).results
    expect([proposed!.status, proposed!.origin, proposed!.scope.agentId]).toEqual(['waiting', 'agent', 'bot'])
    expect((await memory.readRecord({ filters: { userId: 'alice' } })).results.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['I live in Gdansk'])
    // and it is not used while it waits
    expect((await memory.buildContext('cigars', { filters: { userId: 'alice' } })).memories).toEqual([])
    // nor does the agent see another agent's
    const theirs = await call(app.token, 'POST', '/v1/memories', { userId: 'alice', agentId: 'private', runId: 'p', text: 'x', facts: [{ claim: 'private note' }] })
    const hidden = (theirs.body as { results: { id: string }[] }).results[0]!.id
    expect((await call(bot.token, 'GET', `/v1/memories/${hidden}?userId=alice`)).status).toBe(404)
    expect(JSON.stringify((await call(bot.token, 'GET', '/v1/memories?userId=alice')).body)).not.toContain('private note')
  })

  it('recall never tells an agent what another agent knows', async () => {
    const { call, memory } = await setup()
    const as = (agentId: string, claim: string, extra: object = {}) =>
      memory.add('the dinner plan', { userId: 'alice', agentId, runId: agentId, facts: [{ claim, ...extra }] })
    await as('private', 'dinner secret ingredient', { sensitive: true, pinned: true })
    for (const url of ['/v1/context', '/v1/memories/search']) {
      const answer = await call(bot.token, 'POST', url, { filters: { userId: 'alice' }, query: 'dinner secret ingredient', topK: 1e9 })
      expect(answer.status).toBe(200)
      expect(JSON.stringify(answer.body)).not.toContain('secret ingredient')
    }
    // the same, asked by the person, does see it
    const mine = await call(app.token, 'POST', '/v1/context', { filters: { userId: 'alice' }, query: 'dinner' })
    expect(JSON.stringify(mine.body)).toContain('secret ingredient')
  })

  it('a token must say whose it is', () => {
    expect(() => issueToken({ kind: 'agent', users: '*', agentId: 'a' })).toThrow()
    expect(() => issueToken({ kind: 'agent', users: ['a', 'b'], agentId: 'a' })).toThrow()
    expect(() => issueToken({ kind: 'agent', users: ['a'] })).toThrow()
    expect(() => issueToken({ kind: 'host', users: [] })).toThrow()
    expect(app.stored.hash).not.toContain(app.token)
  })
})

describe('over HTTP', () => {
  let server: Server
  let base: string
  beforeAll(async () => {
    server = await serve(createMemory({ store: new InMemoryStore() }), () => tokens, { port: 0 })
    const address = server.address() as { address: string; port: number }
    expect(address.address).toBe('127.0.0.1')
    base = `http://127.0.0.1:${address.port}`
  })
  afterAll(() => void server.close())

  const send = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { authorization: `Bearer ${app.token}`, ...init.headers } })

  it('answers in JSON and refuses what it cannot read', async () => {
    const ok = await send('/v1/memories', { method: 'POST', body: JSON.stringify({ userId: 'alice', text: 'hello' }) })
    expect([ok.status, ((await ok.json()) as { results: unknown[] }).results]).toEqual([200, []])
    expect((await send('/v1/memories', { method: 'POST', body: '{not json' })).status).toBe(400)
    expect((await send('/v1/memories', { method: 'POST', body: '"text"' })).status).toBe(400)
    expect((await send('/v1/memories', { method: 'POST', body: JSON.stringify({ userId: 'alice', text: 'x'.repeat(1_100_000) }) })).status).toBe(413)
    const record = (await (await send('/v1/record?userId=alice')).json()) as { results: { text: string }[] }
    expect(record.results.map((m) => m.text)).toEqual(['hello'])
  })
})
