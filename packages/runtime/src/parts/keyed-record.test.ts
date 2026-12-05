import { describe, expect, it } from 'vitest'
import { atomicWriteText, createKeyedRecordStore, safeFileStem } from './keyed-record'
import { fakeFs } from './fs.fixture'

interface Rec { v: number; n: string }
const isRec = (x: unknown): boolean => typeof x === 'object' && x !== null && typeof (x as Rec).n === 'string'

describe('keyed record store', () => {
  it('writes pretty JSON through a temp file and a rename, and reads it back', async () => {
    const fs = fakeFs()
    const store = createKeyedRecordStore<Rec>({ backend: fs, dir: '/d', suffix: '.rec.json', validate: isRec })
    await store.put('a', { v: 1, n: 'x' })
    expect([...fs.files.keys()]).toEqual(['/d/a.rec.json'])
    expect(fs.files.get('/d/a.rec.json')).toBe('{\n  "v": 1,\n  "n": "x"\n}')
    expect(await store.get('a')).toEqual({ status: 'ok', value: { v: 1, n: 'x' } })
    expect(await store.get('b')).toEqual({ status: 'missing' })
  })

  it('a plain write on a backend that cannot rename', async () => {
    const fs = fakeFs({ rename: false })
    await atomicWriteText(fs, '/f', 'x')
    expect(fs.files.get('/f')).toBe('x')
  })

  it('a failed rename leaves the old file whole and no reader sees the half-written one', async () => {
    const fs = fakeFs()
    const store = createKeyedRecordStore<Rec>({ backend: fs, dir: '/d', suffix: '.json' })
    await store.put('a', { v: 1, n: 'old' })
    fs.rename = async () => { throw new Error('crash') }
    await expect(store.put('a', { v: 2, n: 'new' })).rejects.toThrow('crash')
    expect(await store.get('a')).toEqual({ status: 'ok', value: { v: 1, n: 'old' } })
  })

  it('reports a corrupt record and leaves its file alone', async () => {
    const fs = fakeFs()
    const store = createKeyedRecordStore<Rec>({ backend: fs, dir: '/d', suffix: '.json', validate: isRec })
    fs.files.set('/d/bad.json', 'not json')
    fs.files.set('/d/wrong.json', '{"v":1}')
    expect((await store.get('bad')).status).toBe('corrupt')
    expect(await store.get('wrong')).toEqual({ status: 'corrupt', reason: 'invalid' })
    fs.failRead.add('/d/bad.json')
    expect(await store.get('bad')).toMatchObject({ status: 'corrupt', reason: 'unreadable' })
    expect(fs.files.get('/d/bad.json')).toBe('not json')
    expect(fs.files.get('/d/wrong.json')).toBe('{"v":1}')
  })

  it('upgrades an older format with the caller\'s function, given the stored version', async () => {
    const fs = fakeFs()
    const seen: unknown[] = []
    const store = createKeyedRecordStore<Rec>({
      backend: fs, dir: '/d', suffix: '.json', validate: isRec, versionField: 'v',
      upgrade: (value, version) => { seen.push(version); return version === 1 ? { v: 2, n: (value as { name: string }).name } : value },
    })
    fs.files.set('/d/old.json', '{"v":1,"name":"was"}')
    expect(await store.get('old')).toEqual({ status: 'ok', value: { v: 2, n: 'was' } })
    expect(seen).toEqual([1])
    expect(fs.files.get('/d/old.json')).toBe('{"v":1,"name":"was"}') // reading does not rewrite
  })

  it('an upgrade that throws makes the record corrupt', async () => {
    const fs = fakeFs()
    const store = createKeyedRecordStore<Rec>({ backend: fs, dir: '/d', suffix: '.json', upgrade: () => { throw new Error('no') } })
    fs.files.set('/d/a.json', '{}')
    expect(await store.get('a')).toMatchObject({ status: 'corrupt', reason: 'unreadable' })
  })

  it('lists records by key, corrupt ones marked, other files ignored; remove is quiet when nothing is there', async () => {
    const fs = fakeFs()
    const store = createKeyedRecordStore<Rec>({ backend: fs, dir: '/d', suffix: '.rec.json', validate: isRec })
    await store.put('b', { v: 1, n: 'b' })
    await store.put('a', { v: 1, n: 'a' })
    fs.files.set('/d/c.rec.json', '{')
    fs.files.set('/d/readme.txt', 'hi')
    const listed = await store.list()
    expect(listed.map((l) => [l.key, l.read.status])).toEqual([['a', 'ok'], ['b', 'ok'], ['c', 'corrupt']])
    await store.remove('a')
    await store.remove('nothing')
    expect((await store.list()).map((l) => l.key)).toEqual(['b', 'c'])
    expect(await createKeyedRecordStore<Rec>({ backend: fs, dir: '/none', suffix: '.json' }).list()).toEqual([])
  })

  it('safeFileStem keeps a safe id and tells two unsafe ones apart', () => {
    expect(safeFileStem('abc_1-2')).toBe('abc_1-2')
    expect(safeFileStem('a/b')).toMatch(/^a_b-[0-9a-f]+$/)
    expect(safeFileStem('a/b')).not.toBe(safeFileStem('a_b'))
    expect(safeFileStem('a b')).not.toBe(safeFileStem('a/b'))
  })
})
