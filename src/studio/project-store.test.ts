import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { openProjectStore } from './project-store'

describe('the project store', () => {
  it('keeps, lists, reads back, replaces and removes projects', async () => {
    const store = await openProjectStore({ factory: new IDBFactory(), now: (() => { let n = 0; return () => new Date(Date.UTC(2026, 11, 16, 0, 0, n++)) })() })
    expect(store.persistent).toBe(true)
    await store.put('a', new Uint8Array([1, 2, 3]))
    await store.put('b', new Uint8Array([4]))
    expect((await store.list()).map((p) => p.name)).toEqual(['b', 'a'])
    expect(Array.from((await store.get('a')) ?? [])).toEqual([1, 2, 3])
    await store.put('a', new Uint8Array([9, 9]))
    expect((await store.list()).find((p) => p.name === 'a')?.size).toBe(2)
    await store.remove('b')
    expect((await store.list()).map((p) => p.name)).toEqual(['a'])
    expect(await store.get('b')).toBeUndefined()
  })

  it('says so, and keeps nothing, where the browser has no storage', async () => {
    const store = await openProjectStore({ factory: null })
    expect(store.persistent).toBe(false)
    expect(await store.list()).toEqual([])
    await expect(store.put('a', new Uint8Array([1]))).rejects.toThrow(/blocks storage/)
  })
})
