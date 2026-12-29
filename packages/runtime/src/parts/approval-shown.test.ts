// A yes is bound to what was shown, not only to what would be done.
import { describe, it, expect } from 'vitest'
import { createApprovals, fingerprintOf, memoryStore, MAYBE_APPLIED_WARNING, type ActionKind, type Pending, type Shown } from './approval'
import { fileStore } from './approval-file-store'
import { chatPendingCodec } from './approval-chat-format'
import { trustedStamp, trustedByConversationKind, TRUSTED_BASIS } from './approval-trusted'
import { sha256Hex, canonicalJson } from './canonical'
import { fakeFs } from './fs.fixture'

/** `basis` never changes: everything the preview reads from `world` is outside it. */
function setup(store = memoryStore()) {
  const world = {
    summary: 'send', details: 'to bob' as string | undefined, warnings: [] as string[], reversible: true,
    items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }] as Shown['items'],
    fail: undefined as Error | undefined,
  }
  const applied: unknown[] = []
  const kind: ActionKind<{ text: string }, string> = {
    parse: (raw) => raw as { text: string },
    async preview() {
      return { basis: null, shown: structuredClone({ summary: world.summary, details: world.details, warnings: world.warnings, reversible: world.reversible, ...(world.items ? { items: world.items } : {}) }) }
    },
    async apply(_p, ctx) {
      if (world.fail) throw world.fail
      applied.push(ctx.items)
      return 'ok'
    },
  }
  return { world, applied, store, approvals: createApprovals({ kinds: { send: kind }, store }) }
}

type World = ReturnType<typeof setup>['world']
const changes: [string, (w: World) => void][] = [
  ['summary', (w) => { w.summary = 'send to everyone' }],
  ['details', (w) => { w.details = 'to mallory' }],
  ['details removed', (w) => { w.details = undefined }],
  ['a warning added', (w) => { w.warnings = ['careful'] }],
  ['reversible', (w) => { w.reversible = false }],
  ['becomes reversible', () => {}],
  ['an item label', (w) => { w.items![1]!.label = 'something else' }],
  ['the items no longer listed at all', (w) => { w.items = undefined }],
]

describe('the approval covers what was shown', () => {
  it.each(changes)('refuses when %s changed, with the new preview, which can then be approved', async (name, change) => {
    const s = setup()
    if (name === 'becomes reversible') s.world.reversible = false
    const p = await s.approvals.stage('send', { text: 'x' })
    if (name === 'becomes reversible') s.world.reversible = true
    else change(s.world)
    const r = await s.approvals.approve(p.id, p.fingerprint)
    expect(r).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(s.applied).toEqual([])
    const current = (r as { current: Pending }).current
    expect(current.fingerprint).not.toBe(p.fingerprint)
    expect((await s.approvals.get(p.id))!.fingerprint).toBe(current.fingerprint)
    // The old yes stays void, however often it is given.
    expect(await s.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(await s.approvals.approve(p.id, current.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('a warning that went away is a changed preview too', async () => {
    const s = setup()
    s.world.warnings = ['careful']
    const p = await s.approvals.stage('send', { text: 'x' })
    s.world.warnings = []
    expect(await s.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
  })

  it('the order of items and warnings does not matter', async () => {
    const s = setup()
    s.world.warnings = ['one', 'two']
    const p = await s.approvals.stage('send', { text: 'x' })
    s.world.warnings.reverse()
    s.world.items!.reverse()
    expect((await s.approvals.get(p.id))!.fingerprint).toBe(p.fingerprint)
    expect(await s.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('a gone item is tolerated and a newly listed one is not applied', async () => {
    const s = setup()
    const p = await s.approvals.stage('send', { text: 'x' })
    s.world.items = [{ id: 'new', label: 'N' }, { id: 'c', label: 'C' }, { id: 'a', label: 'A' }]
    const seen = (await s.approvals.get(p.id))!
    expect(seen.fingerprint).toBe(p.fingerprint)
    expect(seen.shown.items!.map((i) => i.id)).toEqual(['c', 'a'])
    expect(await s.approvals.approve(p.id, seen.fingerprint)).toMatchObject({ status: 'applied' })
    expect(s.applied).toEqual([['a', 'c']])
  })

  it('a gone item does not excuse other changed words', async () => {
    const s = setup()
    const p = await s.approvals.stage('send', { text: 'x' })
    s.world.items!.pop()
    s.world.summary = 'send 2'
    expect(await s.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
  })

  it('a refused preview lists the new items, and its yes covers them', async () => {
    const s = setup()
    const p = await s.approvals.stage('send', { text: 'x' })
    s.world.items!.push({ id: 'd', label: 'D' })
    s.world.summary = 'send 4'
    const r = (await s.approvals.approve(p.id, p.fingerprint)) as { current: Pending }
    expect(r.current.shown.items!.map((i) => i.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(await s.approvals.approve(p.id, r.current.fingerprint)).toMatchObject({ status: 'applied' })
    expect(s.applied).toEqual([['a', 'b', 'c', 'd']])
  })

  it('an item slipped into, or out of, the stored list voids the approval', async () => {
    for (const tamper of [(i: NonNullable<Shown['items']>) => [...i, { id: 'd', label: 'D' }], (i: NonNullable<Shown['items']>) => i.slice(1)]) {
      const s = setup()
      const p = await s.approvals.stage('send', { text: 'x' })
      s.world.items!.push({ id: 'd', label: 'D' })
      await s.store.put({ ...p, shown: { ...p.shown, items: tamper(p.shown.items!) } })
      expect(await s.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
      expect(s.applied).toEqual([])
    }
  })

  it('after an unknown outcome the warning is covered, and so are later words', async () => {
    const s = setup()
    const p = await s.approvals.stage('send', { text: 'x' })
    s.world.fail = new Error('timeout')
    const r = (await s.approvals.approve(p.id, p.fingerprint)) as { status: string; current: Pending }
    s.world.fail = undefined
    expect(r.status).toBe('outcome_unknown')
    expect(r.current.shown.warnings).toContain(MAYBE_APPLIED_WARNING)
    expect((await s.approvals.get(p.id))!.fingerprint).toBe(r.current.fingerprint)
    expect(await s.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    s.world.details = 'other'
    expect(await s.approvals.approve(p.id, r.current.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(await s.approvals.approve(p.id, (await s.approvals.get(p.id))!.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('a record stored by the earlier version is approved once it is shown again, not with its old fingerprint', async () => {
    const fs = fakeFs()
    const s = setup(fileStore(fs, '/p'))
    const payload = { text: 'x' }
    const old = await sha256Hex(canonicalJson({ kind: 'send', payload, basis: null }))
    await s.store.put({ id: 'o', kind: 'send', payload, basis: null, fingerprint: old, stagedAt: new Date().toISOString(), shown: { summary: 'send', details: 'to bob', reversible: true, items: s.world.items!.slice() } })
    const r = await s.approvals.approve('o', old)
    expect(r).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(s.applied).toEqual([])
    expect(await s.approvals.approve('o', (await s.approvals.get('o'))!.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('stored trusted records keep the fingerprint they were given', async () => {
    const payload = { a: 1 }
    const old = await sha256Hex(canonicalJson({ kind: 'write', payload, basis: TRUSTED_BASIS }))
    expect((await trustedStamp('write', payload)).fingerprint).toBe(old)
    expect(await fingerprintOf({ kind: 'write', payload, basis: TRUSTED_BASIS, attempts: 0 })).toBe(old)
    const fs = fakeFs()
    const store = fileStore(fs, '/p', { ...chatPendingCodec({ formatVersion: 2 }), claim: 'in_place' })
    const applied: unknown[] = []
    const approvals = createApprovals({ store, kinds: { write: trustedByConversationKind({ parse: (r) => r, async apply(x) { applied.push(x) } }) } })
    await store.put({ id: 'w', kind: 'write', payload, ...(await trustedStamp('write', payload)), stagedAt: new Date().toISOString() })
    expect(await approvals.approve('w', old)).toMatchObject({ status: 'applied' })
    expect(applied).toEqual([payload])
  })
})
