// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemory, directMemory, fromMem0, InMemoryStore, mem0Backend, type Backend, type BackendItem, type Mem0 } from './index.js'

/** A backend in memory, which can be switched off, and can keep what it deletes the way a history would. */
function fake(o: { keepsHistory?: boolean } = {}) {
  const items = new Map<string, BackendItem & { userId: string }>()
  const kept: string[] = []
  let next = 0
  const self = {
    down: false,
    texts: () => [...items.values()].map((i) => i.memory).sort(),
    kept,
    backend: {
      name: 'fake',
      async add(input, scope) {
        up()
        const memory = typeof input === 'string' ? input : input.map((m) => m.content).join(' ')
        const item = { id: `t${++next}`, memory, userId: scope.userId }
        items.set(item.id, item)
        return [item]
      },
      async search(query, scope, limit) {
        up()
        const wanted = query.toLowerCase().split(/\W+/).filter(Boolean)
        return [...items.values()].filter((i) => i.userId === scope.userId && wanted.some((w) => i.memory.toLowerCase().includes(w))).slice(0, limit)
      },
      async get(id) {
        up()
        return items.get(id)
      },
      async getAll(scope) {
        up()
        return [...items.values()].filter((i) => i.userId === scope.userId)
      },
      async update(id, text) {
        up()
        items.get(id)!.memory = text
      },
      async delete(id) {
        up()
        const item = items.get(id)
        if (item && o.keepsHistory) kept.push(item.memory)
        items.delete(id)
        return { erased: !o.keepsHistory }
      },
      async deleteAll(scope) {
        up()
        for (const [id, i] of items) if (i.userId === scope.userId) items.delete(id)
      },
    } satisfies Backend,
  }
  function up(): void {
    if (self.down) throw new Error('backend is down')
  }
  return self
}

const filters = { userId: 'alice' }
const say = (memory: ReturnType<typeof createMemory>, claim: string, attribute: string, userId = 'alice') =>
  memory.add(claim, { userId, runId: 'c1', facts: [{ claim, attribute }] })

describe('governed mode: a backend as one more index', () => {
  const setup = (o: { keepsHistory?: boolean } = {}) => {
    const theirs = fake(o)
    const errors: unknown[] = []
    const memory = createMemory({ store: new InMemoryStore(), index: theirs.backend, onError: (e) => errors.push(e) })
    return { theirs, memory, errors }
  }

  it('gives the backend approved text only, and takes it back when it no longer holds', async () => {
    const { theirs, memory } = setup()
    const [city] = (await say(memory, 'lives in Oslo', 'city')).results
    await memory.propose('likes jazz', { userId: 'alice' })
    expect(theirs.texts()).toEqual(['lives in Oslo'])
    await memory.update(city!.id, { memory: 'lives in Bergen' }, { filters })
    expect(theirs.texts()).toEqual(['lives in Bergen'])
    await memory.delete(city!.id, { filters })
    expect(theirs.texts()).toEqual([])
  })

  it('finds through the backend, but only what our records still allow', async () => {
    const { theirs, memory } = setup()
    const [city] = (await say(memory, 'lives in Oslo', 'city')).results
    theirs.down = true
    await memory.delete(city!.id, { filters })
    theirs.down = false
    // The delete never reached them; what they return for it is ignored.
    expect(theirs.texts()).toEqual(['lives in Oslo'])
    expect((await memory.search('Oslo', { filters })).memories).toEqual([])
  })

  it('keeps working while the backend is down, and catches up', async () => {
    const { theirs, memory, errors } = setup()
    theirs.down = true
    await say(memory, 'lives in Oslo', 'city')
    expect((await memory.search('Oslo', { filters })).memories.map((m) => m.memory)).toEqual(['lives in Oslo'])
    expect(errors.length).toBeGreaterThan(0)
    theirs.down = false
    await say(memory, 'has a dog', 'pet')
    expect(theirs.texts()).toEqual(['has a dog', 'lives in Oslo'])
  })

  it('keeps users apart, and empties the backend with deleteAll', async () => {
    const { theirs, memory } = setup()
    await say(memory, 'lives in Oslo', 'city')
    await say(memory, 'lives in Rome', 'city', 'bob')
    expect((await memory.search('lives', { filters })).memories.map((m) => m.memory)).toEqual(['lives in Oslo'])
    await memory.deleteAll({ filters })
    expect(theirs.texts()).toEqual(['lives in Rome'])
  })

  it('says when an erase left text in the backend', async () => {
    const { theirs, memory } = setup({ keepsHistory: true })
    const [city] = (await say(memory, 'lives in Oslo', 'city')).results
    await expect(memory.delete(city!.id, { filters, erase: true })).rejects.toMatchObject({ code: 'NotSupported' })
    expect(await memory.get(city!.id, { filters })).toBeUndefined()
    expect(theirs.kept).toEqual(['lives in Oslo'])
  })
})

describe('direct mode: their records', () => {
  it('passes calls on, screens secrets, and reports what is missing', async () => {
    const theirs = fake()
    const memory = directMemory(theirs.backend)
    await memory.add('lives in Oslo <private>at 5 Elm Street</private>', { userId: 'alice', infer: false })
    expect(theirs.texts()).toEqual(['lives in Oslo'])
    expect((await memory.buildContext('Oslo', { filters })).text).toContain('lives in Oslo (unconfirmed)')
    await expect(memory.pending()).rejects.toMatchObject({ code: 'NotSupported' })
    await expect(memory.why()).rejects.toMatchObject({ code: 'NotSupported' })
    expect((await memory.capabilities()).approval).toBe(false)
    theirs.down = true
    expect((await memory.buildContext('Oslo', { filters })).text).toBe('')
    await expect(memory.add('has a dog', { userId: 'alice' })).rejects.toThrow('down')
  })
})

describe('imports', () => {
  const source = { truncated: false, memories: [{ id: 'a', memory: 'lives in Oslo', createdAt: '2026-03-01T00:00:00.000Z', metadata: { tag: 1 } }, { id: 'b', memory: 'likes tea' }] }

  it('brings memories in usable, tagged and unconfirmed, once', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    const dry = await memory.importMemories(source, { filters, from: 'mem0', dryRun: true })
    expect([dry.added.length, (await memory.getAll({ filters })).results.length]).toEqual([2, 0])
    const done = await memory.importMemories(source, { filters, from: 'mem0' })
    expect([done.added.length, done.skipped, done.blocked]).toEqual([2, 0, 0])
    expect((await memory.importMemories(source, { filters, from: 'mem0' })).skipped).toBe(2)
    const city = (await memory.search('Oslo', { filters })).memories[0]!
    expect([city.confirmed, city.status, city.metadata?.importedFrom, city.metadata?.tag, city.createdAt]).toEqual([false, 'active', 'mem0', 1, '2026-03-01T00:00:00.000Z'])
    expect((await memory.why(city.id, { filters })).imported?.from).toBe('mem0')
  })

  it('keeps the tag through confirming and correcting, and works on the group', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    await memory.importMemories(source, { filters, from: 'mem0' })
    expect(await memory.confirmImported({ filters, from: 'mem0' })).toBe(2)
    await memory.update('mem0-a', { memory: 'lives in Bergen', metadata: {} }, { filters })
    expect((await memory.imported({ filters, from: 'mem0' })).map((m) => m.metadata?.importedFrom)).toEqual(['mem0', 'mem0'])
    expect(await memory.removeImported({ filters, from: 'mem0' })).toBe(2)
    expect((await memory.getAll({ filters })).results).toEqual([])
  })

  it('does not bring back what was forgotten', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    await memory.neverLearn(['likes tea'], { filters })
    const done = await memory.importMemories(source, { filters, from: 'mem0' })
    expect([done.added.map((a) => a.memory), done.blocked]).toEqual([['lives in Oslo'], 1])
  })
})

// The same guarantees against mem0's own library, where it is installed:
// MEMORY_TEST_MEM0=/path/to/node_modules/mem0ai/dist/oss/index.mjs
const real = process.env.MEMORY_TEST_MEM0

describe.skipIf(!real)('with a real mem0', () => {
  let server: Server | undefined
  const dirs: string[] = []
  afterAll(() => {
    server?.close()
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })

  /** Stand-in embeddings (shared words are near), so that no service is called. */
  async function open(o: { history?: boolean } = {}): Promise<Mem0> {
    const embed = (text: string): number[] => {
      const v = new Array<number>(64).fill(0.001)
      for (const w of text.toLowerCase().match(/\p{L}+/gu) ?? []) v[[...w].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 0) % 64]! += 1
      const n = Math.hypot(...v)
      return v.map((x) => x / n)
    }
    server ??= createServer((req, res) => {
      let body = ''
      req.on('data', (d) => (body += d))
      req.on('end', () => {
        const j = JSON.parse(body || '{}') as { input?: string | string[]; encoding_format?: string }
        res.setHeader('content-type', 'application/json')
        const vector = (t: string) => (j.encoding_format === 'base64' ? Buffer.from(new Float32Array(embed(t)).buffer).toString('base64') : embed(t))
        res.end(JSON.stringify({ data: [j.input ?? []].flat().map((t, index) => ({ index, embedding: vector(t) })), usage: {} }))
      })
    })
    if (!server.listening) await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
    const baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`
    const dir = mkdtempSync(join(tmpdir(), 'mem0-'))
    dirs.push(dir)
    process.env.MEM0_TELEMETRY = 'false'
    const { Memory } = (await import(/* @vite-ignore */ real!)) as { Memory: new (config: unknown) => Mem0 }
    const api = { apiKey: 'unused', baseURL, model: 'stand-in' }
    const mem0 = new Memory({
      embedder: { provider: 'openai', config: { ...api, embeddingDims: 64 } },
      llm: { provider: 'openai', config: api },
      vectorStore: { provider: 'memory', config: { dimension: 64, dbPath: join(dir, 'vectors.db') } },
      historyDbPath: join(dir, 'history.db'),
      disableHistory: !o.history,
    })
    return mem0
  }
  it('holds the approved text only, replaces it, forgets it and keeps users apart', async () => {
    const mem0 = await open()
    const errors: unknown[] = []
    const memory = createMemory({ store: new InMemoryStore(), index: mem0Backend(mem0), onError: (e) => errors.push(e) })
    const held = async (userId: string) => (await mem0.getAll({ filters: { user_id: userId }, topK: 100 })).results.map((m) => m.memory).sort()
    const [city] = (await say(memory, 'lives in Oslo', 'city')).results
    await say(memory, 'lives in Rome', 'city', 'bob')
    await memory.propose('likes jazz', { userId: 'alice' })
    expect([await held('alice'), await held('bob')]).toEqual([['lives in Oslo'], ['lives in Rome']])
    expect((await memory.search('lives', { filters })).memories.map((m) => m.memory)).toContain('lives in Oslo')
    await memory.update(city!.id, { memory: 'lives in Bergen' }, { filters })
    expect(await held('alice')).toEqual(['lives in Bergen'])
    await memory.delete(city!.id, { filters })
    expect(await held('alice')).toEqual([])
    await memory.deleteAll({ filters: { userId: 'bob' } })
    expect(await held('bob')).toEqual([])
    expect(errors).toEqual([])
  })

  // mem0's SQLite stores delete rows without overwriting them, so what is checked is that nothing can get the text back.
  it('erases when its history is off, and says so when it is on', async () => {
    const clean = await open()
    const a = createMemory({ store: new InMemoryStore(), index: mem0Backend(clean) })
    const [one] = (await say(a, 'allergic to quinces', 'allergy')).results
    const theirs = (await clean.getAll({ filters: { user_id: 'alice' } })).results[0]!.id
    await a.delete(one!.id, { filters, erase: true })
    expect([await clean.get(theirs), await clean.history(theirs), (await clean.search('quinces', { filters: { user_id: 'alice' } })).results]).toEqual([null, [], []])

    const kept = await open({ history: true })
    const b = createMemory({ store: new InMemoryStore(), index: mem0Backend(kept) })
    const [two] = (await say(b, 'allergic to quinces', 'allergy')).results
    await expect(b.delete(two!.id, { filters, erase: true })).rejects.toMatchObject({ code: 'NotSupported' })
  })

  it('imports what mem0 holds, including a user id with a space', async () => {
    const mem0 = await open()
    await directMemory(mem0Backend(mem0)).add('lives in Oslo', { userId: 'Ann Lee', infer: false })
    for (let i = 0; i < 25; i++) await mem0.add(`fact number ${i}`, { userId: 'Ann%20Lee', infer: false })
    const memory = createMemory({ store: new InMemoryStore() })
    const done = await memory.importMemories(await fromMem0(mem0, 'Ann Lee'), { filters: { userId: 'Ann Lee' }, from: 'mem0' })
    expect([done.added.length, done.truncated]).toEqual([26, false])
  })
})
