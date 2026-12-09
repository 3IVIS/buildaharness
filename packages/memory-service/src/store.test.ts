// @vitest-environment node
// Runs the store contract against every MemoryStore: in-memory, file and Postgres. The Postgres tests run only when DATABASE_URL points at
// Postgres (and the `pg` package is installed); otherwise they are reported as skipped, never as passed.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FileMemoryStore } from './file-store'
import { createPgMemoryStore, PgMemoryStore } from './pg-store'
import { InMemoryMemoryStore } from './store'
import { defineStoreContract, type Backend } from './store-contract'

const dirs: string[] = []
const memory: Backend = { name: 'in-memory', make: async () => ({ store: new InMemoryMemoryStore(), cleanup: async () => {} }) }
const file: Backend = {
  name: 'file',
  make: async () => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-store-'))
    dirs.push(dir)
    return { store: new FileMemoryStore(dir), cleanup: async () => rmSync(dir, { recursive: true, force: true }) }
  },
}
const databaseUrl = process.env.DATABASE_URL ?? ''
const postgres: Backend = {
  name: 'postgres',
  make: async () => {
    const store = (await createPgMemoryStore({ connectionString: databaseUrl })) as PgMemoryStore
    await store.ensureSchema()
    return { store, cleanup: () => store.close() }
  },
}

afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

defineStoreContract(memory)
defineStoreContract(file)

// CI sets MEMORY_POSTGRES_REQUIRED=1: there, a missing database is a failure, not a quiet skip.
it.runIf(process.env.MEMORY_POSTGRES_REQUIRED === '1')('a Postgres database was provided (MEMORY_POSTGRES_REQUIRED=1)', () => {
  expect(databaseUrl).toMatch(/^postgres(ql)?:\/\//)
})

describe.skipIf(!/^postgres(ql)?:\/\//.test(databaseUrl))('postgres (DATABASE_URL)', () => {
  defineStoreContract(postgres)
})

describe('the file store', () => {
  it('survives a restart: a new instance over the same directory reads what the old one wrote', async () => {
    const { store, cleanup } = await file.make()
    await store.setList('o:1', 'facts:durable', [{ text: 'kept' }])
    await store.setState('o:1', 'memory:off', { off: true })
    const dir = (store as unknown as { dir: string }).dir
    const again = new FileMemoryStore(dir)
    expect(await again.getList('o:1', 'facts:durable')).toEqual([{ text: 'kept' }])
    expect(await again.getState('o:1', 'memory:off')).toEqual({ off: true })
    await cleanup()
  })
  it('names a file by the base64url of the owner, so an owner cannot name a path', async () => {
    const { store, cleanup } = await file.make()
    await store.setList('../../etc/passwd', 'facts:durable', [])
    const dir = (store as unknown as { dir: string }).dir
    expect(await new FileMemoryStore(dir).getList('../../etc/passwd', 'facts:durable')).toEqual([])
    expect(await new FileMemoryStore(dir).getList('other', 'facts:durable')).toBeNull()
    await cleanup()
  })
})
