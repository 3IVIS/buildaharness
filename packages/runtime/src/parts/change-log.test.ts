import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { createApprovals, memoryStore } from './approval'
import { adapterLogStore, createChangeLog, undoKind, type ChangeLogStore, type Subject } from './change-log'
import { fileSubject } from './file-changes'
import { fakeFs, gate } from './fs.fixture'

/** Messages in folders: a write can fail per item, throw part way, move to a new id, or stop half way. */
function mail() {
  const items = new Map<string, string>([['1', 'inbox'], ['2', 'inbox'], ['3', 'inbox']])
  const control = { failIds: new Set<string>(), throwAfter: undefined as number | undefined, renumber: false, hold: undefined as Promise<void> | undefined, writes: 0 }
  const subject: Subject<string> = {
    async read(id) { return items.get(id) ?? null },
    async write(changes) {
      control.writes++
      await control.hold
      const out: { id: string; newId?: string; error?: string }[] = []
      for (const [i, c] of changes.entries()) {
        if (control.throwAfter !== undefined && i >= control.throwAfter) throw new Error('connection lost')
        if (control.failIds.has(c.id)) { out.push({ id: c.id, error: 'refused' }); continue }
        const newId = control.renumber ? `${c.id}'` : c.id
        items.delete(c.id)
        if (c.to !== null) items.set(newId, c.to)
        out.push({ id: c.id, ...(newId !== c.id ? { newId } : {}) })
      }
      return out
    },
    same: (a, b) => a === b,
  }
  return { items, control, subject }
}

const wanted = (...ids: string[]) => ids.map((id) => ({ id, next: (before: string | null) => (before === null ? null : 'archive') }))

function setup(opts: { ceiling?: number; adapter?: InMemoryAdapter; subject?: Subject<string> } = {}) {
  const m = mail()
  const adapter = opts.adapter ?? new InMemoryAdapter()
  const store = adapterLogStore(adapter, { prefix: 'log:', retain: 20 })
  const log = createChangeLog({ kind: 'mail', subject: opts.subject ?? m.subject, store, ...(opts.ceiling ? { ceiling: opts.ceiling } : {}) })
  return { ...m, adapter, store, log }
}

const applyAll = async (log: ReturnType<typeof setup>['log'], ...ids: string[]) => {
  const r = await log.apply(await log.preview(wanted(...ids)), { label: 'archive', confirmed: true })
  if (r.status !== 'applied' && r.status !== 'partial') throw new Error(r.status)
  return r
}

describe('change log', () => {
  it('previews without changing; confirmation above one; ceiling even when confirmed', async () => {
    const { log, items, control } = setup({ ceiling: 2 })
    items.set('4', 'archive')
    const p = await log.preview(wanted('1', '1', '2', '4', 'nope'))
    expect(p).toMatchObject({ unchanged: ['4'], missing: ['nope'], overCeiling: false, needsConfirmation: true })
    expect(await log.apply(p, { label: 'x' })).toEqual({ status: 'needs_confirmation' })
    const big = await log.preview(wanted('1', '2', '3'))
    expect(big.overCeiling).toBe(true)
    expect(await log.apply({ ...big, overCeiling: false }, { label: 'x', confirmed: true })).toEqual({ status: 'over_ceiling' })
    expect(await log.apply(await log.preview(wanted('4')), { label: 'x' })).toEqual({ status: 'nothing' })
    expect(control.writes).toBe(0)
    expect(await log.list()).toEqual([])
  })

  it('applies, logs and undoes exactly, once', async () => {
    const { log, items } = setup()
    const { record } = await applyAll(log, '1', '2')
    expect(record.status).toBe('applied')
    expect(await log.latestUndoable()).toMatchObject({ actionId: record.actionId })
    expect(await log.undo(record.actionId)).toEqual({ restored: ['1', '2'], conflicts: [] })
    expect([...items.values()]).toEqual(['inbox', 'inbox', 'inbox'])
    expect(await log.undo(record.actionId)).toMatchObject({ restored: [], refused: 'already_undone' })
    expect(await log.undo('other')).toMatchObject({ refused: 'not_found' })
    expect(await log.latestUndoable()).toBeUndefined()
  })

  it('survives a restart: a second log over the same adapter can undo', async () => {
    const first = setup()
    const { record } = await applyAll(first.log, '1')
    const second = createChangeLog({ kind: 'mail', subject: first.subject, store: adapterLogStore(first.adapter, { prefix: 'log:', retain: 20 }) })
    expect(await second.undo(record.actionId)).toMatchObject({ restored: ['1'] })
  })

  it('skips what changed between preview and apply', async () => {
    const { log, items } = setup()
    const p = await log.preview(wanted('1', '2'))
    items.set('2', 'trash')
    const r = await log.apply(p, { label: 'x', confirmed: true })
    expect(r).toMatchObject({ status: 'partial', failed: [{ id: '2', reason: 'changed since the preview' }] })
    expect(items.get('2')).toBe('trash')
    items.set('3', 'trash')
    const q = await log.preview(wanted('3'))
    items.set('3', 'inbox')
    expect(await log.apply(q, { label: 'x' })).toMatchObject({ status: 'failed' })
    expect(items.get('3')).toBe('inbox')
  })

  it('concurrent applies of one preview change things once', async () => {
    const { log, control } = setup()
    const p = await log.preview(wanted('1'))
    const results = await Promise.all([log.apply(p, { label: 'x' }), log.apply(p, { label: 'x' })])
    expect(results.map((r) => r.status)).toEqual(['applied', 'nothing'])
    expect(control.writes).toBe(1)
    expect(await log.list()).toHaveLength(1)
  })

  it('does nothing when the intent cannot be logged', async () => {
    const m = mail()
    const store: ChangeLogStore = { put: async () => { throw new Error('disk full') }, get: async () => undefined, list: async () => [], remove: async () => {} }
    const log = createChangeLog({ kind: 'mail', subject: m.subject, store })
    expect(await log.apply(await log.preview(wanted('1')), { label: 'x' })).toMatchObject({ status: 'failed' })
    expect(m.control.writes).toBe(0)
  })

  it('records intent before the effect', async () => {
    const { log, store, control } = setup()
    const hold = gate()
    control.hold = hold.promise
    const running = log.apply(await log.preview(wanted('1')), { label: 'x' })
    await new Promise((r) => setTimeout(r, 5))
    const [stored] = await store.list()
    expect(stored).toMatchObject({ status: 'applying', entries: [{ id: '1', before: 'inbox', after: 'archive' }] })
    expect((await log.list())[0]!.status).toBe('applying') // not settled while it runs here
    expect(await log.previewUndo(stored!.actionId)).toMatchObject({ refused: 'in_progress' })
    expect(await log.undo(stored!.actionId)).toMatchObject({ refused: 'in_progress' })
    hold.open()
    expect(await running).toMatchObject({ status: 'applied' })
  })

  it('logs what did change when the write fails part way, and that can be undone', async () => {
    const { log, items, control } = setup()
    control.throwAfter = 1
    const r = await applyAll(log, '1', '2', '3')
    expect(r.status).toBe('partial')
    expect(r.failed.map((f) => f.id)).toEqual(['2', '3']) // 1 had happened
    expect(r.record.entries.map((e) => e.id)).toEqual(['1'])
    control.throwAfter = undefined
    expect(await log.undo(r.record.actionId)).toMatchObject({ restored: ['1'], conflicts: [] })
    expect(items.get('1')).toBe('inbox')
  })

  it('keeps no record when nothing happened', async () => {
    const { log, control } = setup()
    control.throwAfter = 0
    expect(await log.apply(await log.preview(wanted('1')), { label: 'x' })).toMatchObject({ status: 'failed' })
    expect(await log.list()).toEqual([])
  })

  it('follows new ids', async () => {
    const { log, items, control } = setup()
    control.renumber = true
    const { record } = await applyAll(log, '1')
    expect(record.entries[0]!.id).toBe("1'")
    control.renumber = false
    expect(await log.undo(record.actionId)).toMatchObject({ restored: ["1'"] })
    expect(items.get("1'")).toBe('inbox')
  })

  it.each([
    ['matches the state intended', 'archive', 'applied', 1],
    ['matches the state before', 'inbox', undefined, 0],
    ['matches neither', 'elsewhere', 'partial', 0],
  ])('settles an interrupted record that %s', async (_what, now, status, entries) => {
    const { log, store, items } = setup()
    await store.put({ actionId: 'a1', kind: 'mail', label: 'x', at: '2026-01-01T00:00:00Z', status: 'applying', entries: [{ id: '1', before: 'inbox', after: 'archive' }], notUndoable: [] })
    items.set('1', now)
    const [record] = await log.list()
    expect(record?.status).toBe(status)
    expect(record?.entries.length ?? 0).toBe(entries)
    if (now === 'elsewhere') expect(record!.notUndoable).toMatchObject([{ id: '1' }])
  })

  it('leaves an interrupted record it cannot check', async () => {
    const m = mail()
    const { log, store } = setup({ subject: { ...m.subject, read: async () => { throw new Error('offline') } } })
    await store.put({ actionId: 'a1', kind: 'mail', label: 'x', at: '2026-01-01T00:00:00Z', status: 'applying', entries: [{ id: '1', before: 'inbox', after: 'archive' }], notUndoable: [] })
    expect(await log.undo('a1')).toMatchObject({ refused: 'unsettled' })
    expect((await store.get('a1'))!.status).toBe('applying')
  })

  it('never overwrites what changed since, and reports what is gone', async () => {
    const { log, items } = setup()
    const { record } = await applyAll(log, '1', '2', '3')
    items.set('2', 'trash')
    items.delete('3')
    expect(await log.previewUndo(record.actionId)).toMatchObject({ conflicts: [{ id: '2', reason: 'changed_since' }, { id: '3', reason: 'not_found' }] })
    expect(await log.undo(record.actionId)).toMatchObject({ restored: ['1'], conflicts: [{ id: '2' }, { id: '3' }] })
    expect(items.get('2')).toBe('trash')
    expect((await log.list())[0]!.status).toBe('partly_undone')
    expect(await log.latestUndoable()).toBeUndefined()
  })

  it('a partial failure during undo can be finished later, without redoing what succeeded', async () => {
    const { log, items, control } = setup()
    const { record } = await applyAll(log, '1', '2', '3')
    control.throwAfter = 1
    expect(await log.undo(record.actionId)).toEqual({ restored: ['1'], conflicts: [{ id: '2', reason: 'failed' }, { id: '3', reason: 'failed' }] })
    control.throwAfter = undefined
    items.set('1', 'moved by hand') // already restored: must be left alone
    expect(await log.undo(record.actionId)).toEqual({ restored: ['2', '3'], conflicts: [] })
    expect(items.get('1')).toBe('moved by hand')
    expect((await log.list())[0]!.status).toBe('undone')
  })

  it('an undo cut off before it was recorded counts what is already restored', async () => {
    const { log, items, control } = setup()
    const { record } = await applyAll(log, '1', '2')
    items.set('1', 'inbox')
    const before = control.writes
    expect(await log.undo(record.actionId)).toEqual({ restored: ['1', '2'], conflicts: [] })
    expect(control.writes).toBe(before + 1)
  })

  it('a half-way state is continued only when the subject says it is its own', async () => {
    type S = { folder: string; read: boolean }
    const run = async (halfway: boolean) => {
      let state: S = { folder: 'inbox', read: false }
      let failMove = false
      const subject: Subject<S> = {
        read: async () => ({ ...state }),
        write: async ([c]) => {
          const to = c!.to!
          state.read = to.read
          if (failMove) throw new Error('move failed')
          state = { ...to }
          return [{ id: c!.id }]
        },
        same: (a, b) => a?.folder === b?.folder && a?.read === b?.read,
        ...(halfway ? { halfway: (cur: S | null, from: S | null, to: S | null) => cur?.folder === from?.folder && cur?.read === to?.read } : {}),
      }
      const log = createChangeLog<S>({ kind: 'm', subject, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'p', retain: 5 }) })
      const r = await log.apply(await log.preview([{ id: '1', next: () => ({ folder: 'archive', read: true }) }]), { label: 'x' })
      const id = (r as { record: { actionId: string } }).record.actionId
      failMove = true
      await log.undo(id)
      failMove = false
      return log.undo(id)
    }
    expect(await run(true)).toEqual({ restored: ['1'], conflicts: [] })
    expect(await run(false)).toEqual({ restored: [], conflicts: [{ id: '1', reason: 'changed_since' }] })
  })

  it('concurrent and repeated undos restore once', async () => {
    const { log, control } = setup()
    const { record } = await applyAll(log, '1')
    const results = await Promise.all([log.undo(record.actionId), log.undo(record.actionId)])
    expect(results.map((r) => r.refused)).toEqual([undefined, 'in_progress'])
    expect(control.writes).toBe(2)
  })

  it('keeps the newest records and drops the rest with their content', async () => {
    const adapter = new InMemoryAdapter()
    const store = adapterLogStore(adapter, { prefix: 'log:', retain: 2 })
    let time = 0
    const log = createChangeLog<string>({ kind: 'mail', subject: mail().subject, store, now: () => ++time * 1000, newId: () => `a${time}-${Math.random()}` })
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push((await log.record([{ id: `${i}`, before: 'secret', after: null }], `r${i}`)).actionId)
    expect((await log.list()).map((r) => r.label)).toEqual(['r3', 'r2'])
    expect(await adapter.get(`log:r:${ids[0]}`)).toBeUndefined()
    await Promise.all([1, 2].map((i) => log.record([], `p${i}`)))
    expect(await log.list()).toHaveLength(2)
    await store.clear()
    expect(await log.list()).toEqual([])
    expect(await adapter.get(`log:r:${ids[3]}`)).toBeUndefined()
  })
})

describe('file revert (owner decision: refuses a file changed since)', () => {
  const setupFiles = () => {
    const fs = fakeFs()
    const store = adapterLogStore(new InMemoryAdapter(), { prefix: 'f:', retain: 20 })
    const log = createChangeLog({ kind: 'file', subject: fileSubject(fs, '/ws'), store })
    const approvals = createApprovals({ kinds: { revert: undoKind(log) }, store: memoryStore() })
    const write = async (path: string, content: string) => {
      const r = await log.apply(await log.preview([{ id: path, next: () => content }]), { label: `write ${path}` })
      return (r as { record: { actionId: string } }).record.actionId
    }
    return { fs, log, approvals, write }
  }

  it('restores the content, or removes a created file', async () => {
    const { fs, log, write } = setupFiles()
    fs.files.set('/ws/a', 'old')
    const a = await write('a', 'new')
    const b = await write('dir/b', 'made')
    await log.undo(a)
    await log.undo(b)
    expect(fs.files.get('/ws/a')).toBe('old')
    expect(fs.files.has('/ws/dir/b')).toBe(false)
  })

  it('refuses when the file changed since, at staging and again at approval', async () => {
    const { fs, approvals, write } = setupFiles()
    fs.files.set('/ws/a', 'old')
    const actionId = await write('a', 'new')
    const p = await approvals.stage('revert', { actionId })
    fs.files.set('/ws/a', 'edited by hand')
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    const again = (await approvals.get(p.id))!
    expect(again.shown.warnings?.[0]).toMatch(/changed since/)
    expect(await approvals.approve(p.id, again.fingerprint)).toMatchObject({ status: 'not_applied' })
    expect(fs.files.get('/ws/a')).toBe('edited by hand')
  })

  it('approved once restores; a failed restore has an unknown outcome and can be approved anew', async () => {
    const { fs, approvals, write } = setupFiles()
    fs.files.set('/ws/a', 'old')
    const actionId = await write('a', 'new')
    const p = await approvals.stage('revert', { actionId })
    fs.failWrite.add('/ws/a')
    const r = await approvals.approve(p.id, p.fingerprint)
    expect(r.status).toBe('outcome_unknown')
    fs.failWrite.clear()
    const current = (await approvals.get(p.id))!
    expect(await approvals.approve(p.id, current.fingerprint)).toMatchObject({ status: 'applied', result: { restored: ['a'] } })
    expect(fs.files.get('/ws/a')).toBe('old')
  })

  it('warns when a change since cannot be checked', async () => {
    const { log, approvals } = setupFiles()
    const record = await log.record([{ id: 'a', before: 'old', after: null, unchecked: true }], 'imported')
    const p = await approvals.stage('revert', { actionId: record.actionId })
    expect(p.shown.warnings).toEqual(['a: cannot check whether this changed since'])
  })

  it('does not capture or write outside the workspace, or capture a binary file', async () => {
    const { fs, log } = setupFiles()
    await expect(log.preview([{ id: '../x', next: () => 'y' }])).rejects.toThrow(/outside/)
    fs.files.set('/ws/img', 'PNG\uFFFD')
    await expect(log.preview([{ id: 'img', next: () => 'y' }])).rejects.toThrow(/not a text file/)
    const record = await log.record([{ id: '../../etc/x', before: 'pwn', after: 'q' }], 'tampered')
    expect(await log.undo(record.actionId)).toMatchObject({ restored: [], conflicts: [{ reason: 'failed' }] })
  })
})
