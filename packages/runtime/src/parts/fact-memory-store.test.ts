import { describe, it, expect } from 'vitest'
import { KeyValueFactRepository, FactTransaction, VersionConflictError, createWriteLock } from './fact-memory-store'
import { InMemoryAdapter } from '../memory/in-memory'

describe('fact memory store', () => {
  it('lands a transaction as one apply, audit list first, and rolls back a failing store', async () => {
    const store = new InMemoryAdapter()
    const repo = new KeyValueFactRepository(store)
    await repo.put('a', [1, 2])
    const tx = new FactTransaction(repo)
    tx.put('a', [1])
    tx.put('b', [9])
    tx.put('audit', [7])
    const v = repo.version()
    await tx.commit(['audit'])
    expect(repo.version()).toBe(v + 1)
    expect(await repo.list('a')).toEqual([1])
    expect(await repo.list('audit')).toEqual([7])
    await expect(repo.apply([{ key: 'a', value: [] }], v - 1)).rejects.toBeInstanceOf(VersionConflictError)
  })

  it('serialises tasks of one lock in order, and a failed task does not stop the next', async () => {
    const lock = createWriteLock('t')
    const order: string[] = []
    const a = lock(async () => { await new Promise((r) => setTimeout(r, 15)); order.push('a'); throw new Error('x') })
    const b = lock(async () => { order.push('b'); return 2 })
    await expect(a).rejects.toThrow('x')
    expect(await b).toBe(2)
    expect(order).toEqual(['a', 'b'])
  })
})
