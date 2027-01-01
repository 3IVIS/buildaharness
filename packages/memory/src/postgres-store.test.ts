// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createMemory } from './index.js'
import { PostgresStore } from './postgres-store.js'
import { postgresPool } from './test-stores.js'

describe.skipIf(!process.env.MEMORY_TEST_POSTGRES)('the Postgres store with several writers', () => {
  it('numbers a conversation without gaps or repeats when many write at once', async () => {
    const pool = postgresPool()
    // Two stores on one database, as two server processes would be.
    const writers = [createMemory({ store: new PostgresStore(pool) }), createMemory({ store: new PostgresStore(pool) })]
    await Promise.all(Array.from({ length: 30 }, (_, i) => writers[i % 2]!.add(`m${i}`, { userId: 'alice', runId: 'c' })))
    const line = (await writers[0]!.readRecord({ filters: { userId: 'alice', runId: 'c' }, limit: 100 })).results
    expect(line.map((m) => m.seq)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
    await pool.end()
  })

  it('stores one entry when the same id arrives twice at once', async () => {
    const pool = postgresPool()
    const memory = createMemory({ store: new PostgresStore(pool) })
    const send = () => memory.add([{ role: 'user', content: 'once', id: 'same' }], { userId: 'alice', runId: 'c' })
    await Promise.all([send(), send(), send()])
    expect((await memory.readRecord({ filters: { userId: 'alice' } })).results).toHaveLength(1)
    await pool.end()
  })
})
