// The stores the tests run against. Postgres joins when MEMORY_TEST_POSTGRES names a database.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import 'fake-indexeddb/auto'
import { InMemoryStore } from './in-memory-store.js'
import { IndexedDbStore } from './indexeddb-store.js'
import { PostgresStore } from './postgres-store.js'
import { SqliteStore } from './sqlite-store.js'
import type { RecordStore } from './store.js'

const dirs: string[] = []
const url = process.env.MEMORY_TEST_POSTGRES

export const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'))
  dirs.push(dir)
  return dir
}
export const removeTempDirs = (): void => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))

/** A pool whose tables live in a schema of their own, so that every test starts empty. */
export function postgresPool(): pg.Pool {
  const schema = `t_${Math.random().toString(36).slice(2)}`
  const pool = new pg.Pool({ connectionString: url, max: 4, options: `-c search_path=${schema}`, idleTimeoutMillis: 200, allowExitOnIdle: true })
  const connect = pool.connect.bind(pool)
  const made = new pg.Client({ connectionString: url })
  const ready = made.connect().then(() => made.query(`CREATE SCHEMA ${schema}`)).then(() => made.end())
  // The schema exists before the store's first transaction, which creates the tables; every statement comes after that.
  // The pool's own `query` connects with a callback, so that form is passed through.
  pool.connect = ((callback?: Parameters<typeof connect>[0]) => (callback ? connect(callback) : ready.then(() => connect()))) as typeof pool.connect
  return pool
}

export const stores: [string, () => RecordStore][] = [
  ['in memory', () => new InMemoryStore()],
  ['IndexedDB', () => new IndexedDbStore(`m-${Math.random()}`)],
  ['SQLite', () => new SqliteStore(join(tempDir(), 'memory.db'))],
  ...(url ? ([['Postgres', () => new PostgresStore(postgresPool())]] as [string, () => RecordStore][]) : []),
]
