// Format version 2 of Chat's pending record (a superset of version 1) and the `trusted_by_conversation` kind, through the
// shared approve. See plans/approvals_migration_plan.md, R3.
import { describe, it, expect } from 'vitest'
import type { FsBackend } from '../memory/fs-backend'
import { createApprovals } from './approval'
import { fileStore } from './approval-file-store'
import { chatPendingCodec } from './approval-chat-format'
import { trustedByConversation, trustedByConversationKind, trustedStamp } from './approval-trusted'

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

const DIR = '/ws/.pending-actions'
const AT = '2026-11-01T10:00:00.000Z'
const V1 = `{"id":"w1","stagedAt":"${AT}","kind":"write","path":"a.md","content":"hello"}`

function setup(b = memBackend()) {
  const applied: unknown[] = []
  const kinds = {
    write: trustedByConversationKind({
      parse: (raw) => ({ path: String((raw as { path: unknown }).path), content: String((raw as { content: unknown }).content) }),
      async apply(p) { applied.push(p); return 'done' },
    }),
  }
  const store = fileStore(b, DIR, { ...chatPendingCodec({ formatVersion: 2 }), claim: 'in_place' })
  return { b, applied, store, approvals: createApprovals({ kinds, store }) }
}

async function stageV2(s: ReturnType<typeof setup>, id = 'w2', payload = { path: 'a.md', content: 'hi' }) {
  await s.store.put({ id, kind: 'write', payload, ...(await trustedStamp('write', payload)), stagedAt: AT })
}

describe('format version 2', () => {
  it('is a superset of version 1: Chat keys keep their place, shared keys follow, formatVersion sits after stagedAt', async () => {
    const s = setup()
    await stageV2(s)
    const rec = JSON.parse(s.b.files.get(`${DIR}/w2.json`)!) as Record<string, unknown>
    expect(Object.keys(rec)).toEqual(['id', 'stagedAt', 'formatVersion', 'kind', 'path', 'content', 'basis', 'shown', 'fingerprint'])
    expect(rec.formatVersion).toBe(2)
    expect(typeof rec.fingerprint).toBe('string')
    expect((rec.fingerprint as string).length).toBeGreaterThan(10)
  })

  it('a version 1 only reader (the exact-bytes codec) reads a v2 record as Chat\'s own keys', async () => {
    const s = setup()
    await stageV2(s)
    const v1 = chatPendingCodec()
    const read = v1.decode(JSON.parse(s.b.files.get(`${DIR}/w2.json`)!))!
    expect(v1.encode(read)).toEqual({ id: 'w2', stagedAt: AT, kind: 'write', path: 'a.md', content: 'hi' })
    // a reader that ignores unknown keys sees the Chat keys at the top level
    expect(JSON.parse(s.b.files.get(`${DIR}/w2.json`)!)).toMatchObject({ kind: 'write', path: 'a.md', content: 'hi' })
  })

  it('keeps the chain link and shared fields through a raw read/rewrite, and keeps nextPendingActionId out of the fingerprint', async () => {
    const s = setup()
    await stageV2(s)
    const before = (await s.store.get('w2'))!
    const raw = JSON.parse(s.b.files.get(`${DIR}/w2.json`)!) as Record<string, unknown>
    raw.nextPendingActionId = 'n1'
    s.b.files.set(`${DIR}/w2.json`, JSON.stringify(raw))
    const after = (await s.store.get('w2'))!
    expect(after.nextId).toBe('n1')
    expect(after.fingerprint).toBe(before.fingerprint)
    expect(after.payload).toEqual(before.payload)
  })

  it('reads a version 1 record with the same codec (empty fingerprint, no shared fields)', async () => {
    const b = memBackend()
    b.files.set(`${DIR}/w1.json`, V1)
    const s = setup(b)
    expect(await s.store.get('w1')).toMatchObject({ kind: 'write', fingerprint: '', basis: null, payload: { path: 'a.md', content: 'hello' } })
  })

  it('a stray basis/shown/fingerprint key in a v1 record is payload, as before', () => {
    const rec = chatPendingCodec().decode({ id: 'x', stagedAt: AT, kind: 'k', basis: 1, fingerprint: 'f' })!
    expect(rec.payload).toEqual({ basis: 1, fingerprint: 'f' })
    expect(rec.fingerprint).toBe('')
  })

  it('a higher unknown version is read best effort', () => {
    const rec = chatPendingCodec().decode({ id: 'x', stagedAt: AT, kind: 'k', formatVersion: 9, fingerprint: 'f', basis: null, shown: { summary: 's', reversible: false }, extra: 1 })!
    expect(rec.fingerprint).toBe('f')
    expect(rec.payload).toEqual({ extra: 1 })
  })
})

describe('trusted_by_conversation through the shared approve', () => {
  it('approves a stored v2 pending record with the fingerprint the person was given', async () => {
    const s = setup()
    await stageV2(s)
    const shown = (await s.approvals.get('w2'))!
    expect(shown.fingerprint).not.toBe('')
    expect(shown.fingerprint).toBe((await s.store.get('w2'))!.fingerprint) // stored == recomputed over the stored payload
    const r = await s.approvals.approve('w2', shown.fingerprint)
    expect(r.status).toBe('applied')
    expect(s.applied).toEqual([{ path: 'a.md', content: 'hi' }])
    expect(s.b.files.has(`${DIR}/w2.json`)).toBe(false)
  })

  it('refuses a v2 record whose payload was edited after the fingerprint was given', async () => {
    const s = setup()
    await stageV2(s)
    const fp = (await s.approvals.get('w2'))!.fingerprint
    const raw = JSON.parse(s.b.files.get(`${DIR}/w2.json`)!) as Record<string, unknown>
    raw.content = 'EVIL'
    s.b.files.set(`${DIR}/w2.json`, JSON.stringify(raw))
    const r = await s.approvals.approve('w2', fp)
    expect(r.status).toBe('refused')
    expect(s.applied).toEqual([])
  })

  it('REFUSES a decoded v1 record (empty fingerprint) of a kind that is not trusted, with the view fingerprint and with an empty one', async () => {
    const b = memBackend()
    b.files.set(`${DIR}/w1.json`, V1)
    const applied: unknown[] = []
    const plain = { parse: (r: unknown) => r, preview: async () => ({ basis: null, shown: { summary: 's', reversible: false } }), async apply(p: unknown) { applied.push(p); return 'ok' } }
    const store = fileStore(b, DIR, { ...chatPendingCodec(), claim: 'in_place' })
    const approvals = createApprovals({ kinds: { write: plain }, store })
    const viewFp = (await approvals.get('w1'))!.fingerprint
    for (const fp of [viewFp, '']) expect(await approvals.approve('w1', fp)).toMatchObject({ status: 'refused', reason: 'invalid' })
    expect(applied).toEqual([])
    expect(b.files.get(`${DIR}/w1.json`)).toBe(V1) // v1 codec: untouched and not stuck
    expect(await store.claim('w1')).toBeDefined()
  })

  it('a trusted kind approves a decoded v1 record by id: the fingerprint is computed over the stored payload at approve time, and the file stays v1', async () => {
    const b = memBackend()
    b.files.set(`${DIR}/w1.json`, V1)
    const s = setup(b)
    const fp = (await s.approvals.get('w1'))!.fingerprint
    expect(fp).not.toBe('')
    expect(await s.approvals.approve('w1', '')).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(await s.approvals.approve('w1', fp)).toMatchObject({ status: 'applied' })
    expect(s.applied).toEqual([{ path: 'a.md', content: 'hello' }])
  })

  it('trustedByConversation marks an existing kind: its own preview and apply run', async () => {
    const b = memBackend()
    b.files.set(`${DIR}/w1.json`, V1)
    const seen: unknown[] = []
    const inner = { parse: (r: unknown) => r, preview: async () => ({ basis: { n: 1 }, shown: { summary: 'own', reversible: false } }), async apply(p: unknown) { seen.push(p); return 1 } }
    const approvals = createApprovals({ kinds: { write: trustedByConversation(inner) }, store: fileStore(b, DIR, { ...chatPendingCodec(), claim: 'in_place' }) })
    const shown = (await approvals.get('w1'))!
    expect(shown.shown.summary).toBe('own')
    expect(await approvals.approve('w1', shown.fingerprint)).toMatchObject({ status: 'applied' })
    expect(seen).toHaveLength(1)
  })
})
