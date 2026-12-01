// @vitest-environment node
// The documents and move parts over the real file system, in temporary folders: real links, real binary files, real rename.
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InMemoryAdapter, adapterLogStore, createApprovals, createFileMover, fileStore, listDocuments, readDocument, documentModelInput, type MoveResult } from '@buildaharness/runtime'
import { nodeFileFingerprint, nodeFsBackend } from './fs-backend.js'

describe.skipIf(process.platform === 'win32')('documents and moves on disk', () => {
  let dir: string
  let root: string
  let outside: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'docs-moves-'))
    root = join(dir, 'folder')
    outside = join(dir, 'outside')
    await mkdir(root)
    await mkdir(outside)
    await writeFile(join(outside, 'secret.txt'), 'SECRET')
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('lists and reads without following real links', async () => {
    await writeFile(join(root, 'a.md'), '# A')
    await mkdir(join(root, 'sub'))
    await writeFile(join(root, 'sub', 'b.txt'), 'b')
    await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'))
    await symlink(outside, join(root, 'leakdir'))
    await symlink(join(root, 'a.md'), join(root, 'alias.md'))
    await symlink(root, join(root, 'sub', 'loop'))
    await symlink(join(dir, 'nowhere'), join(root, 'dangling.md'))
    const folder = { fs: nodeFsBackend(), root }
    const r = await listDocuments(folder)
    expect(r.documents.map((d) => d.id)).toEqual(['a.md', 'sub/b.txt'])
    expect(r.skipped.filter((s) => /link/.test(s.reason)).map((s) => s.path).sort()).toEqual(['alias.md', 'dangling.md', 'leak.txt', 'leakdir', 'sub/loop'])
    // swapped for a link after listing
    const [a] = r.documents
    await rm(join(root, 'a.md'))
    await symlink(join(outside, 'secret.txt'), join(root, 'a.md'))
    expect(await readDocument(folder, a!)).toMatchObject({ ok: false })
    expect(JSON.stringify(await documentModelInput(folder, a!))).not.toContain('SECRET')
  })

  it('works when the folder itself is reached through a link', async () => {
    await writeFile(join(root, 'a.md'), 'A')
    const via = join(dir, 'via')
    await symlink(root, via)
    const r = await listDocuments({ fs: nodeFsBackend(), root: via })
    expect(r.documents.map((d) => d.id)).toEqual(['a.md'])
  })

  it('skips a huge file without reading it', async () => {
    await writeFile(join(root, 'huge.txt'), Buffer.alloc(3_000_000, 97))
    await writeFile(join(root, 'ok.txt'), 'ok')
    const r = await listDocuments({ fs: nodeFsBackend(), root })
    expect(r.documents.map((d) => d.id)).toEqual(['ok.txt'])
    expect(r.skipped).toEqual([{ path: 'huge.txt', reason: 'larger than 1000000 bytes' }])
  })

  it('moves a binary file byte for byte, notices an edit by bytes, and undoes through approval', async () => {
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x80])
    await writeFile(join(root, 'scan.docx'), bytes)
    await writeFile(join(root, 'note.txt'), 'hello')
    const fs = nodeFsBackend()
    const mover = createFileMover({ fs, root, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'm:', retain: 10 }), fingerprint: nodeFileFingerprint })
    const approvals = createApprovals({ store: fileStore(fs, join(root, '.pending-actions')), kinds: { move: mover.moveKind, undo: mover.undoKind } })

    const p = await approvals.stage('move', { moves: [{ from: 'scan.docx', to: 'filed/2024/scan.docx' }, { from: 'note.txt', to: 'filed/note.txt' }] })
    const r = await approvals.approve(p.id, p.fingerprint)
    expect(r.status).toBe('applied')
    expect((r as { result: MoveResult }).result.failed).toEqual([])
    expect(Buffer.compare(await readFile(join(root, 'filed/2024/scan.docx')), bytes)).toBe(0)
    await expect(lstat(join(root, 'scan.docx'))).rejects.toThrow()

    const rec = (await mover.log.latestUndoable())!
    // an edit that keeps the size and is not visible as text
    await writeFile(join(root, 'filed/2024/scan.docx'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x81]))
    const preview = await mover.log.previewUndo(rec.actionId)
    expect(preview.conflicts).toEqual([{ id: 'scan.docx', reason: 'changed_since' }])
    expect(preview.restorable.map((e) => e.id)).toEqual(['note.txt'])
    const out = await mover.log.undo(rec.actionId)
    expect(out.restored).toEqual(['note.txt'])
    expect(await readFile(join(root, 'note.txt'), 'utf8')).toBe('hello')
    expect((await readFile(join(root, 'filed/2024/scan.docx'))).at(-1)).toBe(0x81)
  })

  it('refuses links and paths outside the real folder', async () => {
    await writeFile(join(root, 'a.txt'), 'a')
    await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'))
    await symlink(outside, join(root, 'door'))
    await symlink(join(dir, 'nowhere'), join(root, 'dangling'))
    const fs = nodeFsBackend()
    const mover = createFileMover({ fs, root, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'm:', retain: 10 }) })
    const approvals = createApprovals({ store: fileStore(fs, join(dir, 'pending')), kinds: { move: mover.moveKind } })
    for (const [from, to] of [['leak.txt', 'x.txt'], ['a.txt', 'door/a.txt'], ['a.txt', 'dangling/a.txt'], ['door/secret.txt', 'x.txt'], ['a.txt', join(outside, 'a.txt')], ['a.txt', '../outside/a.txt']]) {
      await expect(approvals.stage('move', { moves: [{ from, to }] }), `${from} -> ${to}`).rejects.toThrow()
    }
    expect(await readlink(join(root, 'leak.txt'))).toBe(join(outside, 'secret.txt'))
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('SECRET')
  })

  it('a real file with a newline and a right-to-left mark in its name is shown escaped and moved', async () => {
    const name = 'bill‮gpj.exe\n.txt'
    await writeFile(join(root, name), 'x')
    const fs = nodeFsBackend()
    const mover = createFileMover({ fs, root, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'm:', retain: 10 }) })
    const approvals = createApprovals({ store: fileStore(fs, join(dir, 'pending')), kinds: { move: mover.moveKind } })
    const p = await approvals.stage('move', { moves: [{ from: name, to: 'ok/bill.txt' }] })
    expect(p.shown.details).toBe('bill\\u{202e}gpj.exe\\u{a}.txt -> ok/bill.txt')
    expect((await approvals.approve(p.id, p.fingerprint)).status).toBe('applied')
    expect(await readFile(join(root, 'ok/bill.txt'), 'utf8')).toBe('x')
  })
})
