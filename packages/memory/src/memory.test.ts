// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createMemory, InMemoryStore, MemoryError, type RecordStore } from './index.js'
import { SqliteStore } from './sqlite-store.js'

const dirs: string[] = []
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'))
  dirs.push(dir)
  return dir
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

const alice = { userId: 'alice', runId: 'c1' }
const bob = { userId: 'bob', runId: 'c1' }

const stores: [string, () => RecordStore][] = [
  ['in memory', () => new InMemoryStore()],
  ['SQLite', () => new SqliteStore(join(tempDir(), 'memory.db'))],
]

describe.each(stores)('the record (%s)', (_name, open) => {
  const texts = async (memory: ReturnType<typeof createMemory>, filters = alice) =>
    (await memory.readRecord({ filters })).results.map((m) => m.text)

  it('numbers messages and actions in one line per conversation', async () => {
    const memory = createMemory({ store: open() })
    await memory.add([{ role: 'user', content: 'send the invoice' }], alice)
    await memory.recordAction({ tool: 'send_email', summary: 'sent the invoice', outcome: 'succeeded', observedBy: 'runtime' }, alice)
    await memory.add([{ role: 'assistant', content: 'done' }], alice)
    await memory.add('another conversation', { userId: 'alice', runId: 'c2' })
    const line = (await memory.timeline({ filters: alice })).results
    expect(line.map((e) => [e.seq, e.kind])).toEqual([[1, 'message'], [2, 'action'], [3, 'message']])
  })

  it('never shows one user another user', async () => {
    const memory = createMemory({ store: open() })
    await memory.add([{ role: 'user', content: 'alice only', id: 'm1' }], alice)
    await memory.add([{ role: 'user', content: 'bob only', id: 'm1' }], bob)
    expect(await texts(memory)).toEqual(['alice only'])
    expect(await texts(memory, bob)).toEqual(['bob only'])
    expect((await memory.export({ filters: { userId: 'carol' } })).entries).toEqual([])
    await expect(memory.readRecord({ filters: { userId: '' } })).rejects.toThrow(MemoryError)
    await memory.deleteAll({ filters: { userId: 'bob' } })
    expect(await texts(memory)).toEqual(['alice only'])
  })

  it('stores a message with a known id once', async () => {
    const memory = createMemory({ store: open() })
    const history = [{ role: 'user' as const, content: 'hello', id: 'm1' }]
    await memory.add(history, alice)
    await memory.add([...history, { role: 'assistant', content: 'hi', id: 'm2' }], alice)
    expect(await texts(memory)).toEqual(['hello', 'hi'])
  })

  it('keeps private spans, secrets and recalled memory out', async () => {
    const memory = createMemory({ store: open() })
    await memory.add(
      [
        { role: 'user', content: 'my key is sk-abcdefghijklmnopqrstuvwx and <private>the surprise</private> thanks' },
        { role: 'user', content: 'card 4111 1111 1111 1111, order 1234 5678 9012 3456' },
        { role: 'assistant', content: '<memory_notes>lives in Gdansk</memory_notes>' },
        { role: 'user', content: 'not for you', private: true },
      ],
      alice,
    )
    await memory.recordAction(
      { tool: 'fetch', summary: 'fetched', args: { url: 'https://u:hunter2@example.com/x', apiKey: 'abc123' }, outcome: 'succeeded', observedBy: 'runtime' },
      alice,
    )
    // Without the ids: a random one can contain the card's digits.
    const stored = JSON.stringify((await memory.export({ filters: alice })).entries.map(({ id: _id, ...entry }) => entry))
    for (const gone of ['sk-abc', 'surprise', '4111', 'Gdansk', 'not for you', 'hunter2', 'abc123']) expect(stored).not.toContain(gone)
    expect(stored).toContain('1234 5678 9012 3456')
    expect((await memory.readRecord({ filters: alice })).results).toHaveLength(2)
  })

  it('returns pages, in time order across conversations', async () => {
    const memory = createMemory({ store: open() })
    for (let i = 5; i >= 1; i--) await memory.add([{ role: 'user', content: `day ${i}`, timestamp: `2027-01-0${i}T10:00:00Z` }], { userId: 'alice', runId: `c${i}` })
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await memory.readRecord({ filters: { userId: 'alice' }, limit: 2, cursor })
      seen.push(...page.results.map((m) => m.text))
      cursor = page.cursor
      pages++
    } while (cursor)
    expect(seen).toEqual(['day 1', 'day 2', 'day 3', 'day 4', 'day 5'])
    expect(pages).toBe(3)
    const window = await memory.readRecord({ filters: { userId: 'alice' }, since: '2027-01-02T00:00:00Z', until: '2027-01-03T23:00:00Z' })
    expect(window.results.map((m) => m.text)).toEqual(['day 2', 'day 3'])
    await expect(memory.readRecord({ filters: { userId: 'alice' }, cursor: 'nonsense' })).rejects.toThrow(MemoryError)
  })

  it('records a tracked tool call as it really ended', async () => {
    const memory = createMemory({ store: open() })
    const tools = memory.trackTools(
      {
        send: async (to: { address: string }) => `sent to ${to.address}`,
        fail: { execute: async () => { throw new Error('mailbox full') } },
      },
      alice,
    )
    expect(await tools.send({ address: 'x@example.com' })).toBe('sent to x@example.com')
    await expect(tools.fail.execute()).rejects.toThrow('mailbox full')
    const done = (await memory.actions({ filters: alice })).results
    expect(done.map((a) => [a.tool, a.outcome, a.observedBy])).toEqual([['send', 'succeeded', 'runtime'], ['fail', 'failed', 'runtime']])
    expect((await memory.actions({ filters: alice, outcome: 'failed' })).results[0]!.result).toBe('mailbox full')
  })

  it('a tool still returns when the record cannot be written', async () => {
    const store = open()
    const errors: unknown[] = []
    const memory = createMemory({ store, onError: (e) => errors.push(e) })
    const tools = memory.trackTools({ ping: async () => 'pong' }, alice)
    store.append = async () => { throw new Error('disk full') }
    expect(await tools.ping()).toBe('pong')
    expect(errors).toHaveLength(1)
  })

  it('imports an export once, into the user it is given', async () => {
    const from = createMemory({ store: open() })
    await from.add([{ role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }], alice)
    const data = await from.export({ filters: alice })
    const to = createMemory({ store: open() })
    expect(await to.import(data, { filters: { userId: 'dora' } })).toEqual({ added: 2, skipped: 0, memories: 0 })
    expect(await to.import(data, { filters: { userId: 'dora' } })).toEqual({ added: 0, skipped: 2, memories: 0 })
    await to.add('three', { userId: 'dora', runId: 'c1' })
    expect((await to.readRecord({ filters: { userId: 'dora', runId: 'c1' } })).results.map((m) => [m.seq, m.text])).toEqual([[1, 'one'], [2, 'two'], [3, 'three']])
  })
})

describe('the SQLite file', () => {
  it('says which layout it has and refuses a newer one', async () => {
    const path = join(tempDir(), 'memory.db')
    await createMemory({ store: new SqliteStore(path) }).close()
    const db = new DatabaseSync(path)
    expect(db.prepare('PRAGMA user_version').get()!.user_version).toBe(1)
    db.exec('PRAGMA user_version = 2')
    db.close()
    expect(() => new SqliteStore(path)).toThrow(/newer version/)
  })

  const bytes = (dir: string): string => readdirSync(dir).map((f) => readFileSync(join(dir, f)).toString('latin1')).join('')

  it('keeps what was stored after it is reopened', async () => {
    const path = join(tempDir(), 'memory.db')
    const first = createMemory({ store: new SqliteStore(path) })
    await first.add('remember me', alice)
    await first.close()
    const again = createMemory({ store: new SqliteStore(path) })
    expect((await again.readRecord({ filters: alice })).results.map((m) => m.text)).toEqual(['remember me'])
    await again.close()
  })

  it('says so when an erase could not empty the log', async () => {
    const path = join(tempDir(), 'memory.db')
    const memory = createMemory({ store: new SqliteStore(path) })
    await memory.add('zebra-secret', alice)
    const reader = new DatabaseSync(path)
    reader.exec('BEGIN')
    reader.prepare('SELECT count(*) FROM record').get()
    await expect(memory.deleteAll({ filters: { userId: 'alice' }, erase: true })).rejects.toThrow(/try again/)
    reader.exec('COMMIT')
    await memory.deleteAll({ filters: { userId: 'alice' }, erase: true })
    reader.close()
    await memory.close()
  }, 15_000)

  it('holds none of the text after erase', async () => {
    const dir = tempDir()
    const memory = createMemory({ store: new SqliteStore(join(dir, 'memory.db')) })
    for (let i = 0; i < 200; i++) await memory.add(`zebra-secret-${i}`, alice)
    await memory.add('bob stays', bob)
    expect(bytes(dir)).toContain('zebra-secret-7')
    await memory.deleteAll({ filters: { userId: 'alice' }, erase: true })
    expect(bytes(dir)).not.toContain('zebra-secret')
    expect(bytes(dir)).toContain('bob stays')
    await memory.close()
  })
})

describe('the core', () => {
  it('imports no Node module outside the SQLite store', () => {
    const src = dirname(fileURLToPath(import.meta.url))
    const core = readdirSync(src).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'sqlite-store.ts')
    for (const file of core) expect(readFileSync(join(src, file), 'utf8'), file).not.toMatch(/from 'node:|from '\.\/sqlite-store/)
  })
})
