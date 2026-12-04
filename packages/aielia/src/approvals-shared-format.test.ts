// Feature `approvals-shared-format` (plans/approvals_migration_plan.md, R3): default off, v2 records when on, rollback, the MCP
// server's chain link, and the shared approve over a v2 record. stored-formats.test.ts keeps pinning the v1 bytes.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApprovals, fileStore, chatPendingCodec, trustedByConversationKind } from '@buildaharness/runtime/approval'
import type { FsBackend } from '@buildaharness/runtime'
import { stagePendingAction, loadPendingAction, sweepAbandonedPendingActions } from './file-tools.js'
import { recordUndoLogEntry, loadUndoLogEntry, listUndoLogEntries, type UndoLogEntry } from './action-snapshot.js'
import { sharedApprovalFormatEnabled, APPROVALS_SHARED_FORMAT_ENV, APPROVALS_SHARED_FORMAT_CHILD_ENV, APPROVALS_SHARED_FORMAT_FEATURE } from './approvals-shared-format-flag.js'
// @ts-expect-error -- plain .mjs server script without type declarations
import { stagePendingAction as mcpStage } from './file-tools-mcp-server.mjs'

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

const ROOT = '/ws'
const DIR = `${ROOT}/.pending-actions`
const AT = '2026-11-01T10:00:00.000Z'
const saved = { a: process.env[APPROVALS_SHARED_FORMAT_ENV], b: process.env[APPROVALS_SHARED_FORMAT_CHILD_ENV] }
const setOn = (on: boolean) => {
  delete process.env[APPROVALS_SHARED_FORMAT_CHILD_ENV]
  // R4: unset means ON (the default); the operator pin '0' switches v2 off.
  process.env[APPROVALS_SHARED_FORMAT_ENV] = on ? 'on' : '0'
}
afterEach(() => {
  for (const [k, v] of [[APPROVALS_SHARED_FORMAT_ENV, saved.a], [APPROVALS_SHARED_FORMAT_CHILD_ENV, saved.b]] as const) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

describe('the feature', () => {
  it('is an operator switch, default ON (R4), pinned by its variable', () => {
    expect(APPROVALS_SHARED_FORMAT_FEATURE).toMatchObject({ id: 'approvals-shared-format', kind: 'switch', default: true, who: 'operator' })
    expect(sharedApprovalFormatEnabled({})).toBe(true)
    expect(sharedApprovalFormatEnabled({ [APPROVALS_SHARED_FORMAT_ENV]: '1' })).toBe(true)
    expect(sharedApprovalFormatEnabled({ [APPROVALS_SHARED_FORMAT_ENV]: '0' })).toBe(false)
    expect(sharedApprovalFormatEnabled({ [APPROVALS_SHARED_FORMAT_ENV]: 'off' })).toBe(false)
    expect(sharedApprovalFormatEnabled({ [APPROVALS_SHARED_FORMAT_ENV]: 'banana' })).toBe(false)
  })
})

describe('pending actions', () => {
  it('off: writes exactly the v1 bytes (no formatVersion, no shared keys)', async () => {
    setOn(false)
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'x' })
    expect(Object.keys(JSON.parse(b.files.get(`${DIR}/${id}.json`)!))).toEqual(['id', 'stagedAt', 'kind', 'path', 'content'])
  })

  it('on: writes a v2 superset; Chat keys stay at the top level and an old-style read gives the old view', async () => {
    setOn(true)
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'shell', command: 'ls', cwd: ROOT })
    const rec = JSON.parse(b.files.get(`${DIR}/${id}.json`)!) as Record<string, unknown>
    expect(Object.keys(rec)).toEqual(['id', 'stagedAt', 'formatVersion', 'kind', 'command', 'cwd', 'basis', 'shown', 'fingerprint'])
    expect(rec.formatVersion).toBe(2)
    // the app's own reader (and so every v1-only code path) returns Chat's keys only
    expect(await loadPendingAction(b, ROOT, id)).toEqual({ id, stagedAt: rec.stagedAt, kind: 'shell', command: 'ls', cwd: ROOT })
  })

  it('rollback: switching off writes v1 again while v2 files on disk still read, list and sweep', async () => {
    setOn(true)
    const b = memBackend()
    const v2 = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a', content: 'x' })
    setOn(false)
    const v1 = await stagePendingAction(b, ROOT, { kind: 'write', path: 'b', content: 'y' })
    expect(Object.keys(JSON.parse(b.files.get(`${DIR}/${v1.id}.json`)!))).not.toContain('formatVersion')
    expect(await loadPendingAction(b, ROOT, v2.id)).toMatchObject({ path: 'a' })
    expect(await loadPendingAction(b, ROOT, v1.id)).toMatchObject({ path: 'b' })
    const { swept } = await sweepAbandonedPendingActions(b, ROOT, Date.now() + 365 * 86400_000)
    expect(swept.sort()).toEqual([v1.id, v2.id].sort())
  })

  it('the MCP server writes v2 only when told by the parent, and links a chain without losing shared fields', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v2-chain-'))
    process.env[APPROVALS_SHARED_FORMAT_CHILD_ENV] = '1'
    const first = await mcpStage(dir, { kind: 'write', path: 'a', content: 'x' })
    const second = await mcpStage(dir, { kind: 'shell', command: 'pwd', cwd: dir })
    const read = async (id: string) => JSON.parse(await readFile(join(dir, '.pending-actions', `${id}.json`), 'utf-8')) as Record<string, unknown>
    const head = await read(first.id)
    const tail = await read(second.id)
    expect(head).toMatchObject({ formatVersion: 2, nextPendingActionId: second.id, kind: 'write', path: 'a' })
    expect(typeof head.fingerprint).toBe('string')
    expect(head.basis).toBeDefined()
    expect(head.shown).toBeDefined()
    expect(tail).toMatchObject({ formatVersion: 2, chainedFrom: true })
    // the same app reads both
    const b = memBackend()
    for (const id of [first.id, second.id]) b.files.set(`${DIR}/${id}.json`, await readFile(join(dir, '.pending-actions', `${id}.json`), 'utf-8'))
    expect(await loadPendingAction(b, ROOT, first.id)).toMatchObject({ nextPendingActionId: second.id })
  })

  it('the MCP chain link keeps a field it does not know on a v2 head, and runs standalone with the pinning variable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v2-keep-'))
    delete process.env[APPROVALS_SHARED_FORMAT_CHILD_ENV]
    process.env[APPROVALS_SHARED_FORMAT_ENV] = 'true'
    const first = await mcpStage(dir, { kind: 'write', path: 'a', content: 'x' })
    const file = join(dir, '.pending-actions', `${first.id}.json`)
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf-8')), futureField: { k: 1 } }), 'utf-8')
    const second = await mcpStage(dir, { kind: 'write', path: 'b', content: 'y' })
    const head = JSON.parse(await readFile(file, 'utf-8')) as Record<string, unknown>
    expect(head).toMatchObject({ formatVersion: 2, futureField: { k: 1 }, nextPendingActionId: second.id })
    process.env[APPROVALS_SHARED_FORMAT_ENV] = '0'
    const third = await mcpStage(dir, { kind: 'write', path: 'c', content: 'z' })
    expect(JSON.parse(await readFile(join(dir, '.pending-actions', `${third.id}.json`), 'utf-8'))).not.toHaveProperty('formatVersion')
  })

  it('the shared approve approves v2 and v1 records of a trusted kind, refuses a v1 record of another kind', async () => {
    const b = memBackend()
    setOn(true)
    const v2 = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'hello' })
    setOn(false)
    const v1 = await stagePendingAction(b, ROOT, { kind: 'write', path: 'b.md', content: 'old' })
    const applied: unknown[] = []
    const kinds = {
      write: trustedByConversationKind({
        parse: (raw) => ({ path: String((raw as { path: unknown }).path), content: String((raw as { content: unknown }).content) }),
        async apply(p) { applied.push(p); return 'ok' },
      }),
    }
    const approvals = createApprovals({ kinds, store: fileStore(b, DIR, { ...chatPendingCodec(), claim: 'in_place' }) })
    const stored = (await approvals.get(v2.id))!
    expect(await approvals.approve(v2.id, stored.fingerprint)).toMatchObject({ status: 'applied' })
    expect(applied).toEqual([{ path: 'a.md', content: 'hello' }])
    // a v1 record of a trusted kind is approved by id too (fingerprint computed over its stored payload)
    const old = (await approvals.get(v1.id))!
    expect(await approvals.approve(v1.id, '')).toMatchObject({ status: 'refused' })
    expect(await approvals.approve(v1.id, old.fingerprint)).toMatchObject({ status: 'applied' })
    expect(applied).toHaveLength(2)
    // a v1 record of a kind that is not trusted is refused
    setOn(false)
    const v1b = await stagePendingAction(b, ROOT, { kind: 'write', path: 'c.md', content: 'z' })
    const plain = createApprovals({ kinds: { write: { parse: (r: unknown) => r, preview: async () => ({ basis: null, shown: { summary: 's', reversible: false } }), async apply() { applied.push('x'); return 1 } } }, store: fileStore(b, DIR, { ...chatPendingCodec(), claim: 'in_place' }) })
    expect(await plain.approve(v1b.id, (await plain.get(v1b.id))!.fingerprint)).toMatchObject({ status: 'refused', reason: 'invalid' })
    expect(applied).toHaveLength(2)
  })
})

describe('undo log', () => {
  const entry: UndoLogEntry = { id: 'u1', appliedActionId: 'w1', kind: 'write', path: 'a.md', appliedAt: AT, undoable: true, previousContent: 'old' }
  it('off: v1 bytes; on: formatVersion after id and nothing else new; both read the same; rollback keeps v2 files readable', async () => {
    const b = memBackend()
    setOn(false)
    await recordUndoLogEntry(b, ROOT, entry)
    const v1 = b.files.get(`${ROOT}/.undo-log/u1.json`)!
    expect(v1).toBe(JSON.stringify(entry))
    setOn(true)
    await recordUndoLogEntry(b, ROOT, { ...entry, id: 'u2', appliedAt: '2026-11-02T10:00:00.000Z' })
    const raw = JSON.parse(b.files.get(`${ROOT}/.undo-log/u2.json`)!) as Record<string, unknown>
    expect(Object.keys(raw)).toEqual(['id', 'formatVersion', 'appliedActionId', 'kind', 'path', 'appliedAt', 'undoable', 'previousContent'])
    setOn(false)
    expect(await loadUndoLogEntry(b, ROOT, 'u2')).toEqual({ ...entry, id: 'u2', appliedAt: '2026-11-02T10:00:00.000Z' })
    expect((await listUndoLogEntries(b, ROOT)).map((e) => e.id)).toEqual(['u2', 'u1'])
  })
})
