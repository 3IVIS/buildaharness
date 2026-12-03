// The shared parts, configured with Chat's codecs, read the fixtures pinned in packages/aielia/src/stored-formats.test.ts
// and write the same bytes. Keep the fixtures in step with that file.
import { describe, it, expect } from 'vitest'
import type { FsBackend } from '../memory/fs-backend'
import { fileStore } from './approval-file-store'
import { chatPendingCodec } from './approval-chat-format'
import { fileLogStore } from './change-log-files'
import { chatUndoCodec } from './change-log-chat-format'

function memBackend(): FsBackend & { files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    async readTextFile(p) { return files.get(p) },
    async writeTextFile(p, c) { files.set(p, c) },
    async removeFile(p) { files.delete(p) },
    async mkdir() {},
    async readDir(dir) {
      const prefix = `${dir}/`
      return [...files.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))
    },
  }
}

const AT = '2026-11-01T10:00:00.000Z'
const PENDING: Record<string, string> = {
  write: `{"id":"w1","stagedAt":"${AT}","kind":"write","path":"notes/a.md","content":"hello"}`,
  shell: `{"id":"s1","stagedAt":"${AT}","kind":"shell","command":"ls -la","cwd":"/ws"}`,
  email: `{"id":"e1","stagedAt":"${AT}","kind":"email","to":"a@b.c","subject":"Hi","body":"Text","cc":"d@e.f"}`,
  revert: `{"id":"r1","stagedAt":"${AT}","kind":"revert","revertedEntryId":"u1","restore":[{"path":"a.md","content":"old"}],"remove":["new.md"]}`,
  chainedHead: `{"id":"c1","stagedAt":"${AT}","kind":"write","path":"a","content":"x","nextPendingActionId":"c2"}`,
  chainedTail: `{"id":"c2","stagedAt":"${AT}","chainedFrom":true,"kind":"shell","command":"pwd","cwd":"/ws"}`,
}
const UNDO: Record<string, string> = {
  writeUndoable: `{"id":"u1","appliedActionId":"w1","kind":"write","path":"a.md","previousContent":"old","appliedAt":"${AT}","undoable":true}`,
  writeCreated: `{"id":"u2","appliedActionId":"w2","kind":"write","path":"n.md","previousContent":null,"appliedAt":"${AT}","undoable":true}`,
  writeNot: `{"id":"u3","appliedActionId":"w3","kind":"write","path":"b.bin","appliedAt":"${AT}","undoable":false,"reason":"binary file"}`,
  shellUndoable: `{"id":"u4","appliedActionId":"s1","kind":"shell","command":"make","appliedAt":"${AT}","undoable":true,"added":["out.txt"],"modified":[{"path":"m.txt","previousContent":"m0"}],"deleted":[{"path":"d.txt","previousContent":"d0"}],"unsnapshottableChanges":[]}`,
  shellNot: `{"id":"u5","appliedActionId":"s2","kind":"shell","command":"find /","appliedAt":"${AT}","undoable":false,"reason":"workspace too large to snapshot"}`,
}
const DIR = '/ws/.pending-actions'
const LOG = '/ws/.undo-log'

describe('fileStore with chatPendingCodec', () => {
  const store = (b: FsBackend) => fileStore(b, DIR, { ...chatPendingCodec(), claim: 'in_place' })

  it('reads every pinned fixture', async () => {
    const b = memBackend()
    for (const json of Object.values(PENDING)) b.files.set(`${DIR}/${(JSON.parse(json) as { id: string }).id}.json`, json)
    const s = store(b)
    expect(await s.get('w1')).toMatchObject({ id: 'w1', kind: 'write', payload: { path: 'notes/a.md', content: 'hello' }, stagedAt: AT })
    expect(await s.get('c1')).toMatchObject({ nextId: 'c2' })
    expect(await s.get('c2')).toMatchObject({ chainedFrom: true, payload: { command: 'pwd', cwd: '/ws' } })
    expect((await s.list()).map((p) => p.id).sort()).toEqual(['c1', 'c2', 'e1', 'r1', 's1', 'w1'])
  })

  it('writes the fixtures back byte for byte, with no sibling files', async () => {
    for (const json of Object.values(PENDING)) {
      const src = memBackend()
      const id = (JSON.parse(json) as { id: string }).id
      src.files.set(`${DIR}/${id}.json`, json)
      const record = (await store(src).get(id))!
      const out = memBackend()
      await store(out).put(record)
      expect([...out.files.entries()]).toEqual([[`${DIR}/${id}.json`, json]])
    }
  })

  it('claims in place: the file stays, a second claim loses, release and remove behave', async () => {
    const b = memBackend()
    b.files.set(`${DIR}/w1.json`, PENDING.write!)
    const s = store(b)
    const got = (await s.claim('w1'))!
    expect(got.id).toBe('w1')
    expect(await s.claim('w1')).toBeUndefined()
    expect((await s.get('w1'))!.claimed).toBe(true)
    expect([...b.files.keys()]).toEqual([`${DIR}/w1.json`])
    await s.release(got)
    expect(b.files.get(`${DIR}/w1.json`)).toBe(PENDING.write)
    expect((await s.claim('w1'))!.id).toBe('w1')
    await s.remove('w1')
    expect(b.files.size).toBe(0)
  })

  it('ignores .claimed files and corrupt ones, and rejects ids that climb out', async () => {
    const b = memBackend()
    b.files.set(`${DIR}/w1.claimed`, PENDING.write!)
    b.files.set(`${DIR}/bad.json`, '{nope')
    const s = store(b)
    expect(await s.list()).toEqual([])
    expect(await s.get('../x')).toBeUndefined()
  })

  it('a formatVersion is read either way and written only when asked', async () => {
    const b = memBackend()
    const c = chatPendingCodec({ formatVersion: 2 })
    b.files.set(`${DIR}/w1.json`, PENDING.write!)
    const s = fileStore(b, DIR, { ...c, claim: 'in_place' })
    await s.put((await s.get('w1'))!)
    expect(JSON.parse(b.files.get(`${DIR}/w1.json`)!)).toMatchObject({ formatVersion: 2, id: 'w1' })
    expect(await s.get('w1')).toMatchObject({ payload: { path: 'notes/a.md', content: 'hello' } })
  })

  it('defaults are unchanged: without options the store writes the shared shape and .claimed files', async () => {
    const b = memBackend()
    await fileStore(b, DIR).put({ id: 'p1', kind: 'k', payload: {}, basis: null, shown: { summary: 's', reversible: true }, fingerprint: 'f', stagedAt: AT })
    expect(Object.keys(JSON.parse(b.files.get(`${DIR}/p1.json`)!))).toContain('fingerprint')
  })
})

describe('fileLogStore with chatUndoCodec', () => {
  const store = (b: FsBackend, retain = 20) => fileLogStore(b, LOG, { retain, ...chatUndoCodec() })

  it('reads every pinned fixture', async () => {
    const b = memBackend()
    for (const json of Object.values(UNDO)) b.files.set(`${LOG}/${(JSON.parse(json) as { id: string }).id}.json`, json)
    const s = store(b)
    expect(await s.get('u1')).toMatchObject({ actionId: 'u1', kind: 'write', label: 'a.md', entries: [{ id: 'a.md', before: 'old' }], notUndoable: [] })
    expect(await s.get('u2')).toMatchObject({ entries: [{ before: null }] })
    expect(await s.get('u3')).toMatchObject({ entries: [], notUndoable: [{ reason: 'binary file' }] })
    expect((await s.get('u4'))!.entries.map((e) => e.id)).toEqual(['out.txt', 'm.txt', 'd.txt'])
    expect(await s.get('u5')).toMatchObject({ notUndoable: [{ reason: 'workspace too large to snapshot' }] })
    expect((await s.list()).length).toBe(5)
  })

  it('writes each entry byte for byte as the fixture', async () => {
    for (const json of Object.values(UNDO)) {
      const src = memBackend()
      const id = (JSON.parse(json) as { id: string }).id
      src.files.set(`${LOG}/${id}.json`, json)
      const record = (await store(src).get(id))!
      const out = memBackend()
      await store(out).put(record)
      expect([...out.files.entries()]).toEqual([[`${LOG}/${id}.json`, json]])
    }
  })

  it('keeps the newest entries and prunes the oldest', async () => {
    const b = memBackend()
    const s = store(b)
    b.files.set(`${LOG}/u1.json`, UNDO.writeUndoable!)
    const rec = (await s.get('u1'))!
    b.files.clear()
    for (let i = 0; i < 22; i++) await s.put({ ...rec, actionId: `x${i}`, at: `2026-11-01T10:00:${String(i).padStart(2, '0')}.000Z` })
    expect(b.files.size).toBe(20)
    expect(b.files.has(`${LOG}/x0.json`)).toBe(false)
    expect(b.files.has(`${LOG}/x21.json`)).toBe(true)
  })

  it('works with the default codec too', async () => {
    const b = memBackend()
    const s = fileLogStore(b, LOG, { retain: 5 })
    const r = { actionId: 'a1', kind: 'k', label: 'l', at: AT, status: 'applied' as const, entries: [], notUndoable: [] }
    await s.put(r)
    expect(await s.get('a1')).toEqual(r)
    await s.remove('a1')
    expect(await s.list()).toEqual([])
  })
})
