import { describe, expect, it } from 'vitest'
import { createFileAppStores } from './file-app-stores'

describe('createFileAppStores', () => {
  it('keeps each store in its own fixed sub-folder', async () => {
    const files = new Map<string, string>()
    const backend: any = {
      readTextFile: async (p: string) => files.get(p),
      writeTextFile: async (p: string, c: string) => { files.set(p, c) },
      removeFile: async (p: string) => { files.delete(p) },
      mkdir: async () => {},
      readDir: async () => [],
    }
    const s = await createFileAppStores(backend, '/data')
    await s.memory.set('k', { a: 1 })
    await s.checkpointStore.set('k', { b: 2 })
    const paths = [...files.keys()]
    expect(paths.some((p) => p.startsWith('/data/transcripts/'))).toBe(true)
    expect(paths.some((p) => p.startsWith('/data/checkpoints/'))).toBe(true)
    expect(await s.memory.get('k')).toEqual({ a: 1 })
  })
})
