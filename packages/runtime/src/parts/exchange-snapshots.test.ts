import { describe, expect, it } from 'vitest'
import { keepSnapshot, takeSnapshotBefore, EXCHANGE_SNAPSHOTS_KEPT } from './exchange-snapshots'

const store = () => {
  const m = new Map<string, unknown>()
  return { m, get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k) }
}

describe('exchange snapshots', () => {
  it('gives back the value from before the removed exchange, one undo at a time', async () => {
    const s = store()
    await keepSnapshot(s, 'k', 'a', [] as string[], ['a'])
    await keepSnapshot(s, 'k', 'more', ['a'], ['a', 'b'])
    await keepSnapshot(s, 'k', 'more', ['a', 'b'], ['a', 'b'])
    // the latest "more" changed nothing: taking it back changes nothing, not the earlier "more"
    expect(await takeSnapshotBefore(s, 'k', ['more'])).toBeUndefined()
    expect((await takeSnapshotBefore(s, 'k', ['more']))?.value).toEqual(['a'])
    expect((await takeSnapshotBefore(s, 'k', ['a']))?.value).toEqual([])
    expect(s.m.size).toBe(0)
  })

  it('stores nothing while nothing changes, never the words, and a bounded list', async () => {
    const s = store()
    await keepSnapshot(s, 'k', 'hello', 1, 1)
    expect(s.m.size).toBe(0)
    for (let i = 0; i < EXCHANGE_SNAPSHOTS_KEPT + 3; i++) await keepSnapshot(s, 'k', `secret ${i}`, i, i + 1)
    expect(JSON.stringify(s.m.get('k'))).not.toContain('secret')
    expect((await takeSnapshotBefore(s, 'k', ['secret 10', 'secret 11']))?.value).toBe(10)
    expect(await takeSnapshotBefore(s, 'k', ['secret 1'])).toBeUndefined()
  })
})
