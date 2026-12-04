import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { adapterLogStore, createChangeLog } from './change-log'
import { diffSnapshots, fileSubject, SNAPSHOT_MAX_FILE_BYTES, SNAPSHOT_MAX_FILES, snapshotEntries, workspaceSnapshot } from './file-changes'
import { fakeFs } from './fs.fixture'

const ROOT = '/ws'

describe('workspaceSnapshot and diffSnapshots', () => {
  it('skips excluded folders, binary and oversized files', async () => {
    const fs = fakeFs()
    await fs.writeTextFile(`${ROOT}/notes.txt`, 'hello')
    await fs.writeTextFile(`${ROOT}/node_modules/pkg/index.js`, 'x')
    await fs.writeTextFile(`${ROOT}/image.png`, 'PNG\uFFFD')
    await fs.writeTextFile(`${ROOT}/big.txt`, 'x'.repeat(SNAPSHOT_MAX_FILE_BYTES + 1))
    const snap = await workspaceSnapshot(fs, ROOT)
    expect([...snap.files.keys()]).toEqual([`${ROOT}/notes.txt`])
    expect(snap.skipped.map((s) => s.reason).join(' ')).toMatch(/default-excluded.*binary.*size cap/)
    expect(snap.excludedDirSignatures.has(`${ROOT}/node_modules`)).toBe(true)
  })

  it('is truncated over the file ceiling or without stat, and then offers nothing to undo', async () => {
    const fs = fakeFs()
    for (let i = 0; i < SNAPSHOT_MAX_FILES + 5; i++) await fs.writeTextFile(`${ROOT}/f${i}`, 'x')
    const snap = await workspaceSnapshot(fs, ROOT)
    expect(snap.truncationReason).toMatch(/too large/)
    expect(snapshotEntries(snap, snap)).toMatchObject({ entries: [], notUndoable: [{ id: '.' }] })
    expect((await workspaceSnapshot(fakeFs({ stat: false }), ROOT)).truncationReason).toMatch(/does not support recursive/)
  })

  it('classifies changes, flags what it could not capture, and ignores a pathological gitignore pattern', async () => {
    const fs = fakeFs()
    await fs.writeTextFile(`${ROOT}/.gitignore`, `${'*a'.repeat(30)}*b\nignored.log\n`)
    await fs.writeTextFile(`${ROOT}/${'a'.repeat(200)}`, 'x')
    await fs.writeTextFile(`${ROOT}/a.txt`, 'one')
    await fs.writeTextFile(`${ROOT}/b.txt`, 'two')
    const before = await workspaceSnapshot(fs, ROOT)
    await fs.writeTextFile(`${ROOT}/a.txt`, 'one!')
    await fs.removeFile(`${ROOT}/b.txt`)
    await fs.writeTextFile(`${ROOT}/c.txt`, 'three')
    await fs.writeTextFile(`${ROOT}/node_modules/p/i.js`, 'v')
    await fs.writeTextFile(`${ROOT}/ignored.log`, 'y')
    const after = await workspaceSnapshot(fs, ROOT)
    const diff = diffSnapshots(before, after)
    expect(diff).toMatchObject({ added: [`${ROOT}/c.txt`], modified: [{ path: `${ROOT}/a.txt`, previousContent: 'one', newContent: 'one!' }], deleted: [{ path: `${ROOT}/b.txt`, previousContent: 'two' }] })
    expect(diff.unsnapshottableChanges).toContain(`${ROOT}/node_modules`)
  })

  it('a command logged from two snapshots undoes, except what was edited after it', async () => {
    const fs = fakeFs()
    await fs.writeTextFile(`${ROOT}/mod`, 'one')
    await fs.writeTextFile(`${ROOT}/del`, 'two')
    await fs.writeTextFile(`${ROOT}/grow`, 'small')
    const before = await workspaceSnapshot(fs, ROOT)
    await fs.writeTextFile(`${ROOT}/mod`, 'one!')
    await fs.removeFile(`${ROOT}/del`)
    await fs.writeTextFile(`${ROOT}/add`, 'new')
    await fs.writeTextFile(`${ROOT}/grow`, 'x'.repeat(SNAPSHOT_MAX_FILE_BYTES + 1))
    const { entries, notUndoable } = snapshotEntries(before, await workspaceSnapshot(fs, ROOT))
    const log = createChangeLog({ kind: 'file', subject: fileSubject(fs, ROOT), store: adapterLogStore(new InMemoryAdapter(), { prefix: 'f:', retain: 3 }) })
    const record = await log.record(entries, 'make', notUndoable)
    await fs.writeTextFile(`${ROOT}/add`, 'edited since')
    const out = await log.undo(record.actionId)
    expect(out.conflicts).toEqual([{ id: `${ROOT}/add`, reason: 'changed_since' }])
    expect(fs.files.get(`${ROOT}/mod`)).toBe('one')
    expect(fs.files.get(`${ROOT}/del`)).toBe('two')
    expect(fs.files.get(`${ROOT}/grow`)).toBe('small')
    expect(fs.files.get(`${ROOT}/add`)).toBe('edited since')
  })
})

import { shellUndoOutcome, revertPlanOf } from './file-changes'

describe('shell undo outcome and revert plan', () => {
  const snap = (files: Record<string, string>, extra: Record<string, unknown> = {}): any => ({ files: new Map(Object.entries(files)), skipped: [], truncated: false, excludedDirSignatures: new Map(), ...extra })
  it('keeps what to put back, without the new content', () => {
    const o = shellUndoOutcome(snap({ a: '1', b: '2' }), snap({ a: '9', c: '3' }))
    expect(o).toEqual({ undoable: true, added: ['c'], modified: [{ path: 'a', previousContent: '1' }], deleted: [{ path: 'b', previousContent: '2' }], unsnapshottableChanges: [] })
  })
  it('is not undoable after a truncated walk, with the reason', () => {
    expect(shellUndoOutcome(snap({}), snap({}, { truncated: true, truncationReason: 'too big' }))).toEqual({ undoable: false, reason: 'too big' })
    expect(shellUndoOutcome(snap({}, { truncated: true }), snap({}))).toEqual({ undoable: false, reason: 'workspace too large to snapshot' })
  })
  it('plans a revert for a write and a command', () => {
    expect(revertPlanOf({ undoable: false })).toBeUndefined()
    expect(revertPlanOf({ undoable: true, kind: 'write', path: 'p', previousContent: null })).toEqual({ restore: [], remove: ['p'] })
    expect(revertPlanOf({ undoable: true, kind: 'write', path: 'p', previousContent: 'x' })).toEqual({ restore: [{ path: 'p', content: 'x' }], remove: [] })
    expect(revertPlanOf({ undoable: true, kind: 'shell', added: ['n'], modified: [{ path: 'm', previousContent: 'a' }], deleted: [{ path: 'd', previousContent: 'b' }] })).toEqual({ restore: [{ path: 'm', content: 'a' }, { path: 'd', content: 'b' }], remove: ['n'] })
  })
})
