import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { createLocalSettingsStore, createSessionKeyHolder, exportFiles, openIdbFsBackend, sanitiseUploadName, writeUploadedFiles } from './browser'
import type { FsBackend } from './memory/fs-backend'

// What every FsBackend a generated app runs on must do. The browser backend is run through it with and without IndexedDB.
function contract(name: string, make: () => Promise<FsBackend & { stat: NonNullable<FsBackend['stat']> }>): void {
  describe(`FsBackend contract: ${name}`, () => {
    it('reads a missing file as undefined, writes, reads back, overwrites and removes', async () => {
      const fs = await make()
      expect(await fs.readTextFile('/a/x.txt')).toBeUndefined()
      await fs.writeTextFile('/a/x.txt', 'one')
      expect(await fs.readTextFile('/a/x.txt')).toBe('one')
      await fs.writeTextFile('/a/x.txt', 'two')
      expect(await fs.readTextFile('/a/x.txt')).toBe('two')
      await fs.removeFile('/a/x.txt')
      await fs.removeFile('/a/x.txt')
      expect(await fs.readTextFile('/a/x.txt')).toBeUndefined()
    })
    it('lists names one level down, files and folders, and stats both', async () => {
      const fs = await make()
      await fs.writeTextFile('/d/a.txt', 'abc')
      await fs.writeTextFile('/d/sub/b.txt', 'é')
      await fs.mkdir('/d/empty')
      expect((await fs.readDir('/d')).sort()).toEqual(['a.txt', 'empty', 'sub'])
      expect(await fs.stat('/d/a.txt')).toEqual({ isDirectory: false, size: 3 })
      expect(await fs.stat('/d/sub/b.txt')).toEqual({ isDirectory: false, size: 2 })
      expect((await fs.stat('/d/sub'))?.isDirectory).toBe(true)
      expect(await fs.stat('/d/none')).toBeUndefined()
    })
    it('renames over a name and refuses a missing source', async () => {
      const fs = await make()
      await fs.writeTextFile('/r/a.txt', 'A')
      await fs.writeTextFile('/r/b.txt', 'B')
      await fs.rename!('/r/a.txt', '/r/b.txt')
      expect(await fs.readTextFile('/r/a.txt')).toBeUndefined()
      expect(await fs.readTextFile('/r/b.txt')).toBe('A')
      await expect(fs.rename!('/r/none', '/r/c')).rejects.toThrow()
    })
  })
}

contract('IndexedDB', () => openIdbFsBackend({ dbName: `t${Math.random()}`, factory: new IDBFactory() }) as never)
contract('no IndexedDB (in memory)', () => openIdbFsBackend({ factory: null }).then((fs) => fs) as never)

describe('openIdbFsBackend', () => {
  it('keeps files across a reopen of the same database, and says so', async () => {
    const factory = new IDBFactory()
    const first = await openIdbFsBackend({ dbName: 'p', factory })
    expect(first.persistent).toBe(true)
    await first.writeTextFile('/docs/a.txt', 'kept')
    const second = await openIdbFsBackend({ dbName: 'p', factory })
    expect(await second.readTextFile('/docs/a.txt')).toBe('kept')
    expect(second.list()).toEqual([{ path: '/docs/a.txt', size: 4 }])
  })
  it('keeps projects apart by database name and clears', async () => {
    const factory = new IDBFactory()
    const a = await openIdbFsBackend({ dbName: 'a', factory })
    const b = await openIdbFsBackend({ dbName: 'b', factory })
    await a.writeTextFile('/x', '1')
    expect(await b.readTextFile('/x')).toBeUndefined()
    await a.clear()
    expect((await openIdbFsBackend({ dbName: 'a', factory })).list()).toEqual([])
  })
  it('without IndexedDB it works and reports that nothing is kept', async () => {
    const fs = await openIdbFsBackend({ factory: null })
    expect(fs.persistent).toBe(false)
    await fs.writeTextFile('/a', 'x')
    expect(await fs.readTextFile('/a')).toBe('x')
  })
  it('refuses a write past the total limit with a readable message and keeps the old file', async () => {
    const fs = await openIdbFsBackend({ factory: null, maxTotalBytes: 10 })
    await fs.writeTextFile('/a', '12345')
    await expect(fs.writeTextFile('/b', '1234567')).rejects.toThrow(/more than/)
    await fs.writeTextFile('/a', '1234567890')
    expect(await fs.readTextFile('/a')).toBe('1234567890')
  })
})

describe('createLocalSettingsStore', () => {
  it('stores under a prefix and falls back to memory when storage throws', async () => {
    const data = new Map<string, string>()
    const ok = createLocalSettingsStore('p.', { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) })
    await ok.setSetting('spend', 1.5)
    expect(data.get('p.spend')).toBe('1.5')
    expect(await ok.getSetting('spend')).toBe(1.5)
    expect(await ok.getSetting('none')).toBeUndefined()
    const blocked = createLocalSettingsStore('p.', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    await blocked.setSetting('k', { a: 1 })
    expect(await blocked.getSetting('k')).toEqual({ a: 1 })
  })
})

describe('createSessionKeyHolder', () => {
  it('holds a key, clears it and refuses to be serialised', () => {
    const holder = createSessionKeyHolder()
    expect(holder.present).toBe(false)
    holder.set('  sk-test  ')
    expect(holder.get()).toBe('sk-test')
    expect(holder.present).toBe(true)
    expect(() => JSON.stringify(holder)).toThrow(/never serialised/)
    expect(Object.keys(holder).join()).not.toContain('sk-test')
    holder.clear()
    expect(holder.get()).toBeUndefined()
  })
})

const file = (name: string, text: string, size = text.length) => ({ name, size, text: async () => text })

describe('writeUploadedFiles', () => {
  it('writes accepted files, never over an existing one, and lists what it left out and why', async () => {
    const fs = await openIdbFsBackend({ factory: null })
    const first = await writeUploadedFiles(fs, '/docs', [file('a.txt', 'A'), file('b.pdf', 'x'), file('c.md', 'C', 5_000_000), file('', 'x')])
    expect(first.written).toEqual(['a.txt'])
    expect(first.skipped.map((s) => s.reason)).toEqual([expect.stringContaining('.pdf'), expect.stringContaining('larger'), 'no usable name'])
    const second = await writeUploadedFiles(fs, '/docs', [file('a.txt', 'A2'), file('a.txt', 'A3')])
    expect(second.written).toEqual(['a (2).txt', 'a (3).txt'])
    expect(await fs.readTextFile('/docs/a.txt')).toBe('A')
  })
  it('reduces hostile names to one safe file name inside the folder', async () => {
    expect(sanitiseUploadName('../../etc/passwd')).toBe('passwd')
    expect(sanitiseUploadName('..\\..\\x.txt')).toBe('x.txt')
    expect(sanitiseUploadName('.hidden.txt')).toBe('hidden.txt')
    expect(sanitiseUploadName('a\u0000b‮.txt')).toBe('ab.txt')
    const fs = await openIdbFsBackend({ factory: null })
    const r = await writeUploadedFiles(fs, '/docs', [file('../../x.txt', 'X')])
    expect(r.written).toEqual(['x.txt'])
    expect(fs.list().map((f) => f.path)).toEqual(['/docs/x.txt'])
  })
  it('stops at the file count limit', async () => {
    const fs = await openIdbFsBackend({ factory: null })
    const r = await writeUploadedFiles(fs, '/docs', [file('a.txt', 'A'), file('b.txt', 'B'), file('c.txt', 'C')], { maxFiles: 2 })
    expect(r.written).toEqual(['a.txt', 'b.txt'])
    expect(r.skipped[0]!.reason).toContain('more than 2')
  })
})

describe('exportFiles', () => {
  it('returns every file under the root with its path relative to it', async () => {
    const fs = await openIdbFsBackend({ factory: null })
    await fs.writeTextFile('/docs/a.txt', 'A')
    await fs.writeTextFile('/docs/needs-action/b.txt', 'B')
    await fs.writeTextFile('/data/x.json', '{}')
    expect(await exportFiles(fs, '/docs')).toEqual([
      { path: 'a.txt', text: 'A' },
      { path: 'needs-action/b.txt', text: 'B' },
    ])
  })
})
