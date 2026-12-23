// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InMemoryAdapter } from '../memory/in-memory'
import { IndexedDBAdapter } from '../memory/indexeddb'
import { createKeyedRecordStore, type KeyedRecordStore } from './keyed-record'
import { createFileLock, type LockFiles } from './file-lock'
import { createAdapterRecordStore, createRunStore } from './run-store'
import { defineFormat } from './versioned-format'

const absent = (error: unknown) => (error as { code?: string }).code === 'ENOENT'
const files: LockFiles = {
  readTextFile: (p) => readFile(p, 'utf-8').catch((e) => { if (absent(e)) return undefined; throw e }),
  writeTextFile: (p, c) => writeFile(p, c),
  createTextFile: (p, c) => writeFile(p, c, { flag: 'wx' }).then(() => true, (e) => { if (e.code === 'EEXIST') return false; throw e }),
  removeFile: (p) => unlink(p).catch((e) => { if (!absent(e)) throw e }),
  mkdir: async (p) => { await mkdir(p, { recursive: true }) },
  readDir: (p) => readdir(p).catch((e) => { if (absent(e)) return []; throw e }),
  rename: (a, b) => rename(a, b),
}

const dirs: string[] = []
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'run-store-')); dirs.push(d); return d }
afterAll(async () => { await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))) })

// A library example: reading lists and the runs that checked them.
interface List { formatVersion: 1; id: string; title: string; shared: boolean }
interface Check { id: string; listId: string; at: number; ended: boolean }
const format = defineFormat<List>({ name: 'reading list', current: 1 })

let n = 0
const backends: Record<string, () => Promise<{ items: KeyedRecordStore<List>; runs: KeyedRecordStore<Check> }>> = {
  memory: async () => ({ items: createAdapterRecordStore(new InMemoryAdapter()), runs: createAdapterRecordStore(new InMemoryAdapter()) }),
  indexeddb: async () => {
    n++
    return { items: createAdapterRecordStore(new IndexedDBAdapter({ namespace: `lists-${n}` })), runs: createAdapterRecordStore(new IndexedDBAdapter({ namespace: `checks-${n}` })) }
  },
  file: async () => {
    const dir = await temp()
    return { items: createKeyedRecordStore({ backend: files, dir: `${dir}/lists`, suffix: '.json' }), runs: createKeyedRecordStore({ backend: files, dir: `${dir}/checks`, suffix: '.json' }) }
  },
}

describe.each(Object.keys(backends))('run store over %s', (name) => {
  const make = async (clock = { now: 1000 }) => createRunStore<List, Check>({
    ...(await backends[name]!()),
    itemId: (l) => l.id,
    runInfo: (c) => ({ id: c.id, itemId: c.listId, startedAt: c.at, ended: c.ended }),
    retention: { maxRuns: 2, maxAgeMs: 500 },
    now: () => clock.now,
    exchange: { kind: 'reading-lists', read: format.read, onImport: (l) => ({ ...l, shared: false }), withId: (l, id) => ({ ...l, id }), newId: () => 'fresh' },
  })
  const list = (id: string): List => ({ formatVersion: 1, id, title: 'Poetry', shared: true })

  it('adds, changes, lists and removes', async () => {
    const store = await make()
    expect((await store.get('a')).status).toBe('missing')
    await Promise.all([store.update('a', () => list('a')), store.update('a', (l) => l && { ...l, title: `${l.title}!` })])
    expect(await store.get('a')).toMatchObject({ status: 'ok', value: { title: 'Poetry!' } })
    await store.saveRun({ id: 'r1', listId: 'a', at: 900, ended: true })
    expect((await store.list()).items).toHaveLength(1)
    await store.remove('a')
    expect((await store.list()).items).toEqual([])
    expect(await store.runsOf('a')).toEqual([])
  })

  it('drops old and surplus ended runs, never one that has not ended', async () => {
    const clock = { now: 1000 }
    const store = await make(clock)
    await store.saveRun({ id: 'waiting', listId: 'a', at: 100, ended: false })
    for (const [id, at] of [['r1', 700], ['r2', 800], ['r3', 900]] as const) await store.saveRun({ id, listId: 'a', at, ended: true })
    await store.saveRun({ id: 'other', listId: 'b', at: 900, ended: true })
    expect((await store.runsOf('a')).map((r) => r.id)).toEqual(['r3', 'r2', 'waiting'])
    clock.now = 1350
    await store.saveRun({ id: 'r4', listId: 'a', at: 1350, ended: true })
    expect((await store.runsOf('a')).map((r) => r.id)).toEqual(['r4', 'r3', 'waiting'])
    expect(await store.runsOf('b')).toHaveLength(1)
  })

  it('moves items through an export without overwriting', async () => {
    const store = await make()
    await store.update('a', () => list('a'))
    const text = await store.exportItems()
    const { added, refused } = await store.importItems(text)
    expect(refused).toEqual([])
    expect(added).toEqual([{ ...list('fresh'), shared: false }])
    expect(await store.get('a')).toMatchObject({ value: { shared: true } })
    expect((await store.importItems('{"kind":"other"}')).refused).toHaveLength(1)
    expect((await store.importItems('not json')).refused).toHaveLength(1)
  })
})

describe('file lock', () => {
  const clock = { now: 0 }
  const make = async (dir: string, pid: number, dead: number[] = []) =>
    createFileLock({ files, dir, owner: { pid }, isAlive: (o) => !dead.includes(o.pid!), staleMs: 100, heartbeatMs: 60_000, now: () => clock.now })

  it('is held by one, and free after release', async () => {
    const dir = await temp()
    const [a, b] = [await make(dir, 1), await make(dir, 2)]
    const got = await Promise.all([a.tryLock('runner'), b.tryLock('runner')])
    const winner = got.filter(Boolean)
    expect(winner).toHaveLength(1)
    await winner[0]!.release()
    expect(await b.tryLock('runner')).not.toBeNull()
  })

  it('takes over from a dead holder at once, and from a silent one when stale', async () => {
    const dir = await temp()
    const first = (await (await make(dir, 1)).tryLock('runner'))!
    expect(await (await make(dir, 2)).tryLock('runner')).toBeNull()
    const second = (await (await make(dir, 2, [1])).tryLock('runner'))!
    expect(await first.held()).toBe(false)
    await first.release()
    expect(await second.held()).toBe(true)
    clock.now = 500
    const third = await Promise.all([3, 4].map(async (pid) => (await make(dir, pid)).tryLock('runner')))
    expect(third.filter(Boolean)).toHaveLength(1)
    expect(await second.held()).toBe(false)
  })

  it('takes over a half-written lock', async () => {
    const dir = await temp()
    await writeFile(`${dir}/runner.lock`, '')
    expect(await (await make(dir, 1)).claim('runner')).not.toBeNull()
  })
})
