// The store contract, as a function a test file calls once per MemoryStore: in-memory, file and Postgres (see store.test.ts, which only runs the
// Postgres one when DATABASE_URL points at Postgres). A new store is done when it passes this; it also replays the golden history and must
// produce the golden bytes.
import { describe, expect, it } from 'vitest'
import { STORE_KEYS } from './contract'
import { OWNER, dump, goldenFile, json, load, readEverything, sorted, writeScript } from './golden-script'
import type { MemoryStore } from './store'

export interface Backend {
  name: string
  make(): Promise<{ store: MemoryStore; cleanup(): Promise<void> }>
}

const fact = (text: string, extra: Record<string, unknown> = {}) => ({ text, extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 'turn:t', durable: true, source: 'user_asserted', ...extra })
const entry = (seq: number) => ({ seq, at: '2026-01-01T00:00:00.000Z', op: 'add', factId: `f${seq}|x`, store: 'durable', writer: 'w', turn: 't' })
let counter = 0
const owner = () => `contract:${process.pid}:${Date.now()}:${counter++}`

export function defineStoreContract(backend: Backend): void {
  describe(`MemoryStore contract: ${backend.name}`, () => {
  async function withStore(run: (store: MemoryStore, who: string) => Promise<void>): Promise<void> {
    const { store, cleanup } = await backend.make()
    const who = owner()
    try {
      await run(store, who)
    } finally {
      await (store as { clearOwner?(o: string): Promise<void> }).clearOwner?.(who)
      await cleanup()
    }
  }

  it('keeps "absent" and "empty" apart, and preserves order', () => withStore(async (s, o) => {
    expect(await s.getList(o, STORE_KEYS.durable)).toBeNull()
    await s.setList(o, STORE_KEYS.durable, [])
    expect(await s.getList(o, STORE_KEYS.durable)).toEqual([])
    await s.setList(o, STORE_KEYS.durable, [fact('b'), fact('a'), fact('c')])
    expect((await s.getList(o, STORE_KEYS.durable))?.map((f) => f.text)).toEqual(['b', 'a', 'c'])
    await s.setList(o, STORE_KEYS.durable, [fact('z')])
    expect((await s.getList(o, STORE_KEYS.durable))?.map((f) => f.text)).toEqual(['z'])
    await s.delete(o, STORE_KEYS.durable)
    expect(await s.getList(o, STORE_KEYS.durable)).toBeNull()
  }))

  it('stores session lists under facts:<session>, and the audit log under its own key', () => withStore(async (s, o) => {
    await s.setList(o, 'facts:s1', [fact('session one')])
    await s.setList(o, STORE_KEYS.audit, [entry(1), entry(2)])
    expect((await s.getList(o, 'facts:s1'))?.map((f) => f.text)).toEqual(['session one'])
    expect((await s.getList(o, STORE_KEYS.audit))?.map((e) => e.seq)).toEqual([1, 2])
    await s.setList(o, STORE_KEYS.audit, [entry(2), entry(3)]) // rotation: 1 leaves, 3 arrives
    expect((await s.getList(o, STORE_KEYS.audit))?.map((e) => e.seq)).toEqual([2, 3])
    await s.setList(o, STORE_KEYS.audit, [])
    expect(await s.getList(o, STORE_KEYS.audit)).toEqual([])
    await s.delete(o, STORE_KEYS.audit)
    expect(await s.getList(o, STORE_KEYS.audit)).toBeNull()
  }))

  it('stores single objects under state keys', () => withStore(async (s, o) => {
    expect(await s.getState(o, STORE_KEYS.off)).toBeNull()
    await s.setState(o, STORE_KEYS.off, { off: true, at: 'x' })
    expect(await s.getState(o, STORE_KEYS.off)).toEqual({ off: true, at: 'x' })
    await s.setState(o, STORE_KEYS.off, { off: false })
    expect(await s.getState(o, STORE_KEYS.off)).toEqual({ off: false })
    await s.delete(o, STORE_KEYS.off)
    expect(await s.getState(o, STORE_KEYS.off)).toBeNull()
  }))

  it('hands back copies: changing a result changes nothing stored', () => withStore(async (s, o) => {
    await s.setList(o, STORE_KEYS.durable, [fact('a')])
    const read = (await s.getList(o, STORE_KEYS.durable)) as { text: string }[]
    read[0].text = 'changed'
    expect((await s.getList(o, STORE_KEYS.durable))?.[0].text).toBe('a')
  }))

  it('isolates owners', () => withStore(async (s, o) => {
    const other = `${o}:other`
    await s.setList(o, STORE_KEYS.durable, [fact('mine')])
    await s.setList(other, STORE_KEYS.durable, [fact('theirs')])
    expect((await s.getList(o, STORE_KEYS.durable))?.[0].text).toBe('mine')
    expect((await s.getList(other, STORE_KEYS.durable))?.[0].text).toBe('theirs')
    expect(await s.keys(o)).toEqual([STORE_KEYS.durable])
    await (s as { clearOwner?(o: string): Promise<void> }).clearOwner?.(other)
  }))

  it('lists the keys an owner has, sorted', () => withStore(async (s, o) => {
    await s.setState(o, STORE_KEYS.off, { off: true })
    await s.setList(o, STORE_KEYS.pending, [])
    await s.setList(o, STORE_KEYS.audit, [entry(1)])
    await s.setList(o, 'facts:s', [fact('x')])
    expect(await s.keys(o)).toEqual([STORE_KEYS.audit, 'facts:s', STORE_KEYS.pending, STORE_KEYS.off].sort())
  }))

  it('a transaction lands everything together and a throw lands nothing', () => withStore(async (s, o) => {
    await s.setList(o, STORE_KEYS.durable, [fact('before')])
    await s.transaction(o, async () => {
      await s.setList(o, STORE_KEYS.durable, [fact('after')])
      await s.setState(o, STORE_KEYS.off, { off: true })
      expect((await s.getList(o, STORE_KEYS.durable))?.[0].text).toBe('after') // reads see the transaction's own writes
    })
    expect((await s.getList(o, STORE_KEYS.durable))?.[0].text).toBe('after')
    await expect(s.transaction(o, async () => {
      await s.setList(o, STORE_KEYS.durable, [fact('lost')])
      await s.setList(o, STORE_KEYS.retired, [fact('lost too')])
      await s.setState(o, STORE_KEYS.off, { off: false })
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect((await s.getList(o, STORE_KEYS.durable))?.[0].text).toBe('after')
    expect(await s.getList(o, STORE_KEYS.retired)).toBeNull()
    expect(await s.getState(o, STORE_KEYS.off)).toEqual({ off: true })
  }))

  it('transactions of one owner are serialised: no lost update under 15 racing writers', () => withStore(async (s, o) => {
    await s.setList(o, STORE_KEYS.durable, [])
    await Promise.all(Array.from({ length: 15 }, (_, i) => s.transaction(o, async () => {
      const cur = (await s.getList(o, STORE_KEYS.durable)) ?? []
      await new Promise((r) => setTimeout(r, 1))
      await s.setList(o, STORE_KEYS.durable, [...cur, fact(`w${i}`)])
    })))
    expect(await s.getList(o, STORE_KEYS.durable)).toHaveLength(15)
  }))

  it('a transaction may nest (it joins the open one)', () => withStore(async (s, o) => {
    await s.transaction(o, async () => {
      await s.transaction(o, async () => { await s.setState(o, STORE_KEYS.off, { off: true }) })
      expect(await s.getState(o, STORE_KEYS.off)).toEqual({ off: true })
    })
  }))

  it('replays the golden history and stores exactly the golden bytes; reads python-written.json as Python read it', async () => {
    const { store, cleanup } = await backend.make()
    const wipe = async () => { await (store as { clearOwner?(o: string): Promise<void> }).clearOwner?.(OWNER); for (const k of await store.keys(OWNER)) await store.delete(OWNER, k) }
    try {
      await wipe()
      await writeScript(store)
      expect(json(sorted(await dump(store)))).toEqual(goldenFile('ts-written.json').store)
      await wipe()
      await load(store, goldenFile('python-written.json').store)
      expect(json(await readEverything(store))).toEqual(goldenFile('python-written.json').read)
    } finally {
      await wipe()
      await cleanup()
    }
  })
  })
}
