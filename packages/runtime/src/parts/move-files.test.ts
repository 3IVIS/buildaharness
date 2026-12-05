import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { createApprovals, memoryStore, type Approvals } from './approval'
import { adapterLogStore } from './change-log'
import { createFileMover, type FileMover, type MoveResult } from './move-files'
import { gate } from './fs.fixture'
import { linkedFs, type LinkedFs } from './links.fixture'

const ROOT = '/ws'

function app(opts: { fs?: LinkedFs; files?: Record<string, string>; maxMoves?: number } = {}) {
  const fs = opts.fs ?? linkedFs()
  const adapter = new InMemoryAdapter()
  const store = adapterLogStore(adapter, { prefix: 'moves:', retain: 20 })
  const mover: FileMover = createFileMover({ fs, root: ROOT, store, ...(opts.maxMoves ? { maxMoves: opts.maxMoves } : {}) })
  const approvals: Approvals = createApprovals({ store: memoryStore(), kinds: { move: mover.moveKind, undo: mover.undoKind } })
  const ready = Promise.all(Object.entries(opts.files ?? {}).map(([p, c]) => fs.writeTextFile(`${ROOT}/${p}`, c)))
  const exists = (p: string) => fs.files.has(`${ROOT}/${p}`)
  const text = (p: string) => fs.files.get(`${ROOT}/${p}`)
  const move = async (...moves: [string, string][]) => approvals.stage('move', { moves: moves.map(([from, to]) => ({ from, to })) })
  return { fs, mover, approvals, ready, exists, text, move, adapter }
}
const moved = (r: Awaited<ReturnType<Approvals['approve']>>) => (r.status === 'applied' ? (r.result as MoveResult) : undefined)

describe('moving files', () => {
  it('shows exactly what will move, applies it on the matching fingerprint, logs it, and undoes it', async () => {
    const t = app({ files: { 'a.txt': 'alpha', 'b.txt': 'beta' } })
    await t.ready
    const p = await t.move(['a.txt', 'done/a.txt'], ['b.txt', 'done/2024/b.txt'])
    expect(p.shown).toMatchObject({ summary: 'Move 2 files', details: 'a.txt -> done/a.txt\nb.txt -> done/2024/b.txt', reversible: true })
    expect(t.exists('a.txt')).toBe(true) // staging changes nothing
    const r = await t.approvals.approve(p.id, p.fingerprint)
    expect(moved(r)).toMatchObject({ moved: ['a.txt', 'b.txt'], failed: [] })
    expect([t.exists('a.txt'), t.exists('done/a.txt'), t.text('done/2024/b.txt')]).toEqual([false, true, 'beta'])

    const latest = (await t.mover.log.latestUndoable())!
    expect(latest.kind).toBe('file_move')
    const u = await t.approvals.stage('undo', { actionId: latest.actionId })
    expect(u.shown.details).toBe('done/a.txt -> a.txt\ndone/2024/b.txt -> b.txt')
    expect(await t.approvals.approve(u.id, u.fingerprint)).toMatchObject({ status: 'applied' })
    expect([t.text('a.txt'), t.text('b.txt'), t.exists('done/a.txt')]).toEqual(['alpha', 'beta', false])
    expect((await t.mover.log.list())[0]!.status).toBe('undone')
  })

  it('applies only the items that were ticked', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b' } })
    await t.ready
    const p = await t.move(['a.txt', 'x/a.txt'], ['b.txt', 'x/b.txt'])
    const r = await t.approvals.approve(p.id, p.fingerprint, { items: ['b.txt'] })
    expect(moved(r)?.moved).toEqual(['b.txt'])
    expect([t.exists('a.txt'), t.exists('x/b.txt')]).toEqual([true, true])
  })

  it('refuses to apply when the file changed after it was shown, or when it is gone', async () => {
    const t = app({ files: { 'a.txt': 'alpha', 'b.txt': 'beta' } })
    await t.ready
    const p = await t.move(['a.txt', 'x/a.txt'])
    await t.fs.writeTextFile(`${ROOT}/a.txt`, 'alpha edited')
    const r = await t.approvals.approve(p.id, p.fingerprint)
    expect(r.status).toBe('refused')
    expect(t.exists('x/a.txt')).toBe(false)
    const again = await t.approvals.approve(p.id, (r as { current?: { fingerprint: string } }).current?.fingerprint ?? 'x')
    expect(again.status === 'applied' || again.status === 'refused').toBe(true)

    const q = await t.move(['b.txt', 'y/b.txt'])
    await t.fs.removeFile(`${ROOT}/b.txt`)
    expect((await t.approvals.approve(q.id, q.fingerprint)).status).not.toBe('applied')
    expect(t.exists('y/b.txt')).toBe(false)
  })

  it('refuses at staging: outside the folder, links, protected folders, folders, replacing, duplicates and chains', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b', 'dir/c.txt': 'c', '.git/config': 'g' } })
    await t.ready
    await t.fs.writeTextFile('/ws-other/secret.txt', 'SECRET')
    t.fs.links[`${ROOT}/out.txt`] = '/ws-other/secret.txt'
    t.fs.links[`${ROOT}/alias.txt`] = `${ROOT}/a.txt`
    t.fs.links[`${ROOT}/escape`] = '/ws-other'
    t.fs.links[`${ROOT}/dangling`] = '/nowhere'
    const bad: [string, [string, string][]][] = [
      ['..', [['a.txt', '../a.txt']]],
      ['absolute outside', [['a.txt', '/tmp/a.txt']]],
      ['source outside', [['../etc/passwd', 'p.txt']]],
      ['source is a link out', [['out.txt', 'x/out.txt']]],
      ['source is a link in', [['alias.txt', 'x/alias.txt']]],
      ['dest through a link', [['a.txt', 'escape/a.txt']]],
      ['dest through a dangling link', [['a.txt', 'dangling/a.txt']]],
      ['dest exists', [['a.txt', 'b.txt']]],
      ['onto itself', [['a.txt', './a.txt']]],
      ['a folder', [['dir', 'dir2']]],
      ['into git', [['a.txt', '.git/a.txt']]],
      ['out of git', [['.git/config', 'config']]],
      ['the folder itself', [['a.txt', '.']]],
      ['missing', [['nope.txt', 'x.txt']]],
      ['listed twice', [['a.txt', 'x/1'], ['a.txt', 'x/2']]],
      ['same destination', [['a.txt', 'x/1'], ['b.txt', 'x/1']]],
      ['chain', [['a.txt', 'b.txt'], ['b.txt', 'c.txt']]],
      ['parent is a file', [['a.txt', 'b.txt/a.txt']]],
    ]
    for (const [label, moves] of bad) await expect(t.move(...moves), label).rejects.toThrow()
    await expect(t.approvals.stage('move', { moves: [] })).rejects.toThrow()
    await expect(t.approvals.stage('move', { moves: [{ from: 1, to: 'x' }] })).rejects.toThrow()
    await expect(t.approvals.stage('move', {})).rejects.toThrow()
    expect(await t.approvals.list()).toEqual([])
    expect(t.fs.files.size).toBe(5)
  })

  it('refuses hostile destination names, and shows hostile source names escaped', async () => {
    const t = app({ files: { 'a.txt': 'a', 'evil‮gnp.exe': 'e', 'two\nlines.txt': 't' } })
    await t.ready
    for (const to of ['x/new\nline.txt', 'x/rtl‮txt.exe', 'x/zero​width', 'x/back\\slash', 'x/nul\u0000.txt', 'x/trailing.', 'x/trailing ', 'x/long' + 'a'.repeat(300), 'x/' + 'a/'.repeat(600) + 'f']) {
      await expect(t.move(['a.txt', to]), JSON.stringify(to)).rejects.toThrow()
    }
    await expect(t.move(['a\\b.txt', 'x/y'])).rejects.toThrow()
    const p = await t.move(['evil‮gnp.exe', 'x/ok.exe'], ['two\nlines.txt', 'x/ok2.txt'])
    expect(p.shown.details).toBe('evil\\u{202e}gnp.exe -> x/ok.exe\ntwo\\u{a}lines.txt -> x/ok2.txt')
    expect(p.shown.details).not.toMatch(/[‮\n].*[‮]/)
    expect(moved(await t.approvals.approve(p.id, p.fingerprint))?.moved).toEqual(['evil\\u{202e}gnp.exe', 'two\\u{a}lines.txt'])
    expect(t.text('x/ok.exe')).toBe('e')
  })

  it('a file name with a different spelling cannot reuse an approval', async () => {
    const t = app({ files: { 'a.txt': 'a' } })
    await t.ready
    const p = await t.move(['a.txt', 'x/one.txt'])
    const q = await t.move(['a.txt', 'x/two.txt'])
    expect(p.fingerprint).not.toBe(q.fingerprint)
    expect((await t.approvals.approve(p.id, q.fingerprint)).status).toBe('refused')
    expect(t.exists('a.txt')).toBe(true)
  })

  it('applies one of two concurrent approvals of the same record, and of two records that want the same file', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b' } })
    await t.ready
    const p = await t.move(['a.txt', 'x/a.txt'])
    const results = await Promise.all([t.approvals.approve(p.id, p.fingerprint), t.approvals.approve(p.id, p.fingerprint), t.approvals.approve(p.id, p.fingerprint)])
    expect(results.filter((r) => r.status === 'applied')).toHaveLength(1)
    expect(await t.mover.log.list()).toHaveLength(1)

    const one = await t.move(['b.txt', 'y/b.txt'])
    const two = await t.move(['b.txt', 'z/b.txt'])
    const both = await Promise.all([t.approvals.approve(one.id, one.fingerprint), t.approvals.approve(two.id, two.fingerprint)])
    expect(both.filter((r) => r.status === 'applied')).toHaveLength(1)
    expect([t.exists('y/b.txt'), t.exists('z/b.txt')].filter(Boolean)).toHaveLength(1)
    expect(t.exists('b.txt')).toBe(false)
    expect([...t.fs.files.values()].sort()).toEqual(['a', 'b'])
  })

  it('two records that want the same destination: the second is refused, nothing is overwritten', async () => {
    const t = app({ files: { 'a.txt': 'A', 'b.txt': 'B' } })
    await t.ready
    const one = await t.move(['a.txt', 'x/f.txt'])
    const two = await t.move(['b.txt', 'x/f.txt'])
    expect(moved(await t.approvals.approve(one.id, one.fingerprint))).toBeDefined()
    expect((await t.approvals.approve(two.id, two.fingerprint)).status).not.toBe('applied')
    expect([t.text('x/f.txt'), t.text('b.txt')]).toEqual(['A', 'B'])
  })

  it('an approval taken while another is still running waits for it', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b' } })
    await t.ready
    const hold = gate()
    const slow = t.fs.rename!
    t.fs.rename = async (f, to) => { await hold.promise; return slow(f, to) }
    const one = await t.move(['a.txt', 'x/a.txt'])
    const two = await t.move(['b.txt', 'x/b.txt'])
    const first = t.approvals.approve(one.id, one.fingerprint)
    const second = t.approvals.approve(two.id, two.fingerprint)
    await new Promise((r) => setTimeout(r, 20))
    expect(t.exists('x/b.txt')).toBe(false)
    hold.open()
    expect((await Promise.all([first, second])).map((r) => r.status)).toEqual(['applied', 'applied'])
  })

  it('reports a move that fails, loses nothing, and still undoes what did move', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b' } })
    await t.ready
    const real = t.fs.rename!
    t.fs.rename = async (f, to) => { if (f.endsWith('b.txt')) throw new Error('EACCES'); return real(f, to) }
    const p = await t.move(['a.txt', 'x/a.txt'], ['b.txt', 'x/b.txt'])
    const r = await t.approvals.approve(p.id, p.fingerprint)
    expect(moved(r)).toMatchObject({ moved: ['a.txt'], failed: [{ id: 'b.txt', reason: 'EACCES' }] })
    expect([...t.fs.files.values()].sort()).toEqual(['a', 'b'])
    const rec = (await t.mover.log.latestUndoable())!
    expect(rec.status).toBe('partial')
    const u = await t.approvals.stage('undo', { actionId: rec.actionId })
    await t.approvals.approve(u.id, u.fingerprint)
    expect([t.exists('a.txt'), t.exists('x/a.txt')]).toEqual([true, false])
  })

  it('says nothing was applied when every move fails', async () => {
    const t = app({ files: { 'a.txt': 'a' } })
    await t.ready
    t.fs.rename = async () => { throw new Error('EXDEV') }
    const p = await t.move(['a.txt', 'x/a.txt'])
    expect(await t.approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'not_applied', error: expect.stringContaining('EXDEV') })
    expect(t.text('a.txt')).toBe('a')
    expect(await t.mover.log.list()).toEqual([])
  })

  it('writes the log before moving, so an interrupted move is found and can be undone', async () => {
    const t = app({ files: { 'a.txt': 'a' } })
    await t.ready
    const real = t.fs.rename!
    let seenRecord: string | undefined
    t.fs.rename = async (f, to) => {
      seenRecord = JSON.stringify(await t.adapter.get('moves:index'))
      return real(f, to)
    }
    const p = await t.move(['a.txt', 'x/a.txt'])
    await t.approvals.approve(p.id, p.fingerprint)
    expect(JSON.parse(seenRecord!)).toHaveLength(1)
  })
})

describe('undoing a move', () => {
  const movedOnce = async (files: Record<string, string> = { 'a.txt': 'alpha' }) => {
    const t = app({ files })
    await t.ready
    const first = Object.keys(files)[0]!
    const p = await t.move([first, `x/${first}`])
    await t.approvals.approve(p.id, p.fingerprint)
    const rec = (await t.mover.log.latestUndoable())!
    return { t, rec, first }
  }

  it('refuses a file that was edited after the move', async () => {
    const { t, rec } = await movedOnce()
    await t.fs.writeTextFile(`${ROOT}/x/a.txt`, 'alpha, edited')
    const preview = await t.mover.log.previewUndo(rec.actionId)
    expect(preview.restorable).toEqual([])
    expect(preview.conflicts).toEqual([{ id: 'a.txt', reason: 'changed_since' }])
    const u = await t.approvals.stage('undo', { actionId: rec.actionId }).catch((e: Error) => e)
    if (u instanceof Error) expect(u.message).toBeTruthy()
    else expect((await t.approvals.approve(u.id, u.fingerprint)).status).not.toBe('applied')
    expect(t.text('x/a.txt')).toBe('alpha, edited')
    expect(t.exists('a.txt')).toBe(false)
  })

  it('refuses when the moved file is gone or moved again', async () => {
    const { t, rec } = await movedOnce()
    await t.fs.removeFile(`${ROOT}/x/a.txt`)
    expect((await t.mover.log.undo(rec.actionId))).toMatchObject({ restored: [] })
    expect(t.exists('a.txt')).toBe(false)
  })

  it('refuses when something now sits at the original place', async () => {
    const { t, rec } = await movedOnce()
    await t.fs.writeTextFile(`${ROOT}/a.txt`, 'new file with the old name')
    const out = await t.mover.log.undo(rec.actionId)
    expect(out.restored).toEqual([])
    expect(out.conflicts).toEqual([{ id: 'a.txt', reason: 'failed' }])
    expect([t.text('a.txt'), t.text('x/a.txt')]).toEqual(['new file with the old name', 'alpha'])
  })

  it('cannot be run twice, and a second undo changes nothing', async () => {
    const { t, rec } = await movedOnce()
    expect((await t.mover.log.undo(rec.actionId)).restored).toEqual(['a.txt'])
    expect((await t.mover.log.undo(rec.actionId)).refused).toBe('already_undone')
    const results = await Promise.all([t.mover.log.undo(rec.actionId), t.mover.log.undo(rec.actionId)])
    expect(results.every((r) => r.restored.length === 0)).toBe(true)
  })

  it('does not trust a log entry that points outside the folder', async () => {
    const t = app({ files: { 'a.txt': 'a' } })
    await t.ready
    await t.fs.writeTextFile('/ws-other/x.txt', 'OTHER')
    await t.mover.log.record([{ id: 'evil', before: { at: 'from', fingerprint: '5:x' }, after: { at: 'to', fingerprint: '5:x' }, locator: { from: '/ws-other/x.txt', to: `${ROOT}/a.txt` } }], 'forged')
    const rec = (await t.mover.log.latestUndoable())!
    const out = await t.mover.log.undo(rec.actionId)
    expect(out.restored).toEqual([])
    expect(t.text('a.txt')).toBe('a')
    expect(t.fs.files.get('/ws-other/x.txt')).toBe('OTHER')
  })

  it('does not trust a log entry with a link now in its way', async () => {
    const { t, rec } = await movedOnce()
    t.fs.files.delete(`${ROOT}/x/a.txt`)
    await t.fs.writeTextFile('/ws-other/a.txt', 'alpha')
    t.fs.links[`${ROOT}/x`] = '/ws-other'
    const out = await t.mover.log.undo(rec.actionId)
    expect(out.restored).toEqual([])
    expect(t.exists('a.txt')).toBe(false)
  })
})

describe('createFileMover', () => {
  it('needs rename and stat: a copy-and-delete could lose a file', () => {
    const store = adapterLogStore(new InMemoryAdapter(), { prefix: 'm:', retain: 5 })
    expect(() => createFileMover({ fs: linkedFs({ rename: false }), root: ROOT, store })).toThrow(/rename/)
    const noStat = linkedFs()
    delete (noStat as { stat?: unknown }).stat
    expect(() => createFileMover({ fs: noStat, root: ROOT, store })).toThrow(/stat/)
  })

  it('limits one move to maxMoves', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 5; i++) files[`f${i}.txt`] = String(i)
    const t = app({ files, maxMoves: 3 })
    await t.ready
    await expect(t.move(...Object.keys(files).map((f): [string, string] => [f, `x/${f}`]))).rejects.toThrow(/At most 3/)
    await expect(t.move(...Object.keys(files).slice(0, 3).map((f): [string, string] => [f, `x/${f}`]))).resolves.toBeDefined()
  })

  it('uses a byte-exact fingerprint when given one', async () => {
    const fs = linkedFs()
    await fs.writeTextFile(`${ROOT}/a.bin`, 'x')
    const seen: string[] = []
    const mover = createFileMover({ fs, root: ROOT, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'm:', retain: 5 }), fingerprint: async (p) => { seen.push(p); return 'fp' } })
    const approvals = createApprovals({ store: memoryStore(), kinds: { move: mover.moveKind } })
    const p = await approvals.stage('move', { moves: [{ from: 'a.bin', to: 'b/a.bin' }] })
    expect(p.basis).toMatchObject({ moves: [{ fingerprint: 'fp' }] })
    expect(seen.length).toBeGreaterThan(0)
  })
})

describe('planMoves', () => {
  it('keeps the moves staging accepts and says why it left the others out', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c', 'd.txt': 'd', 'e.txt': 'e', 'taken.txt': 'x' } })
    await t.ready
    const plan = await t.mover.planMoves([
      { from: 'a.txt', to: 'out/a.txt' },
      { from: 'b.txt', to: 'out/b\u202e.txt' },
      { from: 'c.txt', to: 'out/c.' },
      { from: 'missing.txt', to: 'out/missing.txt' },
      { from: 'd.txt', to: 'taken.txt' },
      { from: 'e.txt', to: 'out/a.txt' },
      { from: 'a.txt', to: 'out/again.txt' },
      { from: 'x', to: 3 as unknown as string },
    ])
    expect(plan.moves).toEqual([{ from: 'a.txt', to: 'out/a.txt' }])
    expect(plan.later).toEqual([])
    expect(plan.refused.map((r) => r.from)).toEqual(['b.txt', 'c.txt', 'missing.txt', 'd.txt', 'e.txt', 'a.txt', 'x'])
    expect(plan.refused[0]!.reason).toContain('not allowed in a name')
    expect(plan.refused[0]!.reason).toContain('\\u{202e}') // escaped, safe to show
    expect(plan.refused[1]!.reason).toContain('dot or a space')
    expect(plan.refused[2]!.reason).toContain('does not exist')
    expect(plan.refused[3]!.reason).toContain('already exists')
    expect(plan.refused[4]!.reason).toContain('Two files')
    expect(plan.refused[5]!.reason).toContain('listed twice')
    // what it keeps stages without a throw
    await expect(t.approvals.stage('move', { moves: plan.moves })).resolves.toBeDefined()
  })

  it('refuses a destination that is another planned file, and holds back what is over the limit', async () => {
    const t = app({ files: { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c', 'd.txt': 'd' }, maxMoves: 2 })
    await t.ready
    const chain = await t.mover.planMoves([{ from: 'a.txt', to: 'b.txt' }, { from: 'b.txt', to: 'x/b.txt' }])
    expect(chain.moves).toEqual([{ from: 'b.txt', to: 'x/b.txt' }])
    expect(chain.refused[0]!.reason).toContain('already exists')
    const many = await t.mover.planMoves(['a', 'b', 'c', 'd'].map((n) => ({ from: `${n}.txt`, to: `y/${n}.txt` })))
    expect(many.moves.map((m) => m.from)).toEqual(['a.txt', 'b.txt'])
    expect(many.later.map((m) => m.from)).toEqual(['c.txt', 'd.txt'])
  })
})
