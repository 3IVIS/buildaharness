import { describe, expect, it } from 'vitest'
import { createBatchConfirmation } from './batch-confirmation'
import { defineFormat } from './versioned-format'

const memory = () => {
  const data = new Map<string, unknown>()
  return { data, store: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, v), delete: async (k: string) => void data.delete(k) } }
}
const turn = { userMessage: 'u', systemPrompt: 's', sessionId: 'sess' }
const gate = { probedResults: [{ item: 'a' }], remainingItems: ['b', 'c'], projectedTotal: 30 }

describe('batch_confirmation', () => {
  it('stores the state unversioned under batch-pending:<id>, field order kept', async () => {
    const { data, store } = memory()
    const c = createBatchConfirmation<{ item: string }>({ store, newId: () => 'id1' })
    expect(await c.save(turn, gate)).toBe('id1')
    expect(JSON.stringify(data.get('batch-pending:id1'))).toBe('{"userMessage":"u","systemPrompt":"s","sessionId":"sess","probedResults":[{"item":"a"}],"remainingItems":["b","c"],"projectedTotal":30}')
    expect((await c.load('id1'))?.projectedTotal).toBe(30)
    await c.discard('id1')
    expect(await c.load('id1')).toBeUndefined()
  })
  it('writes and reads through a versioned format when one is given', async () => {
    const { data, store } = memory()
    const format = defineFormat<never>({ name: 'batch confirmation', current: 2, steps: { 1: (r) => ({ ...r, projectedTotal: Number(r.projectedTotal ?? 0) }) } })
    const c = createBatchConfirmation<{ item: string }>({ store, newId: () => 'x', format: format as never })
    await c.save(turn, gate)
    expect((data.get('batch-pending:x') as Record<string, unknown>).formatVersion).toBe(2)
    expect((await c.load('x'))?.sessionId).toBe('sess')
    data.set('batch-pending:old', { formatVersion: 1, userMessage: 'u', systemPrompt: 's', sessionId: 'z', probedResults: [], remainingItems: [] })
    expect((await c.load('old'))?.projectedTotal).toBe(0)
    data.set('batch-pending:new', { formatVersion: 9 })
    expect(await c.load('new')).toBeUndefined()
  })
  it('uses a given prefix', async () => {
    const { data, store } = memory()
    const c = createBatchConfirmation<unknown>({ store, prefix: 'p:', newId: () => 'i' })
    await c.save(turn, gate)
    expect([...data.keys()]).toEqual(['p:i'])
  })
})
