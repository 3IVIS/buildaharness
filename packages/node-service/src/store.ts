// What the service keeps, as one JSON file per key: node storage and approvals. Files, so that the operator's command
// line and the running service see the same thing.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { MemoryAdapter } from '@buildaharness/runtime'

const fileName = (key: string) => `${createHash('sha256').update(key).digest('hex')}.json`
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

export async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
}

/** Replaces the file as a whole, readable by its owner only. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  const next = `${path}.${randomUUID()}.tmp`
  await writeFile(next, JSON.stringify(value), { mode: 0o600 })
  await rename(next, path)
}

export async function jsonFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.json'))
  } catch (error) {
    if (missing(error)) return []
    throw error
  }
}

/** One node's storage. Nothing is cached, and `search` finds nothing: a node that needs it needs another store. */
export function fileStorage(dir: string): MemoryAdapter {
  const path = (key: string) => join(dir, fileName(key))
  return {
    get: async (key) => (await readJson<{ value: unknown }>(path(key)))?.value,
    set: async (key, value) => {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeJson(path(key), { value })
    },
    delete: async (key) => rm(path(key), { force: true }),
    search: async () => [],
    clear: async () => rm(dir, { recursive: true, force: true }),
  }
}
