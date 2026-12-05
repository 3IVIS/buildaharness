// R4 and R5 (plans/approvals_migration_plan.md, section 11): format v2 is the default, the operator pin switches back to v1,
// a mixed folder reads whole, and the approve-by-id flow runs on the shared approve (`trusted_by_conversation`).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FsBackend } from '@buildaharness/runtime'
import { stagePendingAction, loadPendingAction, applyPendingAction, discardPendingAction } from './file-tools.js'
import { recordUndoLogEntry, type UndoLogEntry } from './action-snapshot.js'
import { sharedApprovalFormatEnabled, readsApprovalV2, APPROVAL_V2_MIN_READER_VERSION, APPROVALS_SHARED_FORMAT_ENV, APPROVALS_SHARED_FORMAT_CHILD_ENV } from './approvals-shared-format-flag.js'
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
const keys = [APPROVALS_SHARED_FORMAT_ENV, APPROVALS_SHARED_FORMAT_CHILD_ENV]
let saved: (string | undefined)[] = []
beforeEach(() => { saved = keys.map((k) => process.env[k]); for (const k of keys) delete process.env[k] })
afterEach(() => { keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]! }) })
const raw = (b: { files: Map<string, string> }, id: string) => JSON.parse(b.files.get(`${DIR}/${id}.json`)!) as Record<string, unknown>

describe('R4: v2 is the default', () => {
  it('nothing set: the feature is on, staging writes v2, undo entries carry formatVersion', async () => {
    expect(sharedApprovalFormatEnabled({})).toBe(true)
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'x' })
    expect(Object.keys(raw(b, id))).toEqual(['id', 'stagedAt', 'formatVersion', 'kind', 'path', 'content', 'basis', 'shown', 'fingerprint'])
    const entry: UndoLogEntry = { id: 'u1', appliedActionId: id, kind: 'write', path: 'a.md', appliedAt: '2026-11-01T10:00:00.000Z', undoable: true, previousContent: null }
    await recordUndoLogEntry(b, ROOT, entry)
    expect(Object.keys(JSON.parse(b.files.get(`${ROOT}/.undo-log/u1.json`)!))[1]).toBe('formatVersion')
  })

  it('the pin =0 writes the exact v1 bytes', async () => {
    process.env[APPROVALS_SHARED_FORMAT_ENV] = '0'
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'shell', command: 'ls', cwd: ROOT })
    expect(Object.keys(raw(b, id))).toEqual(['id', 'stagedAt', 'kind', 'command', 'cwd'])
  })

  it('the MCP server defaults to v2 with nothing set, v1 with the parent passing 0 or the pin 0, and a mixed folder reads whole', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v2-default-'))
    const read = async (id: string) => JSON.parse(await readFile(join(dir, '.pending-actions', `${id}.json`), 'utf-8')) as Record<string, unknown>
    const a = await mcpStage(dir, { kind: 'write', path: 'a', content: 'x' })
    expect(await read(a.id)).toMatchObject({ formatVersion: 2 })
    process.env[APPROVALS_SHARED_FORMAT_CHILD_ENV] = '0'
    const b = await mcpStage(dir, { kind: 'write', path: 'b', content: 'y' })
    expect(await read(b.id)).not.toHaveProperty('formatVersion')
    // the v1 link writes into a v2 head: the head keeps its shared fields
    expect(await read(a.id)).toMatchObject({ formatVersion: 2, nextPendingActionId: b.id })
    delete process.env[APPROVALS_SHARED_FORMAT_CHILD_ENV]
    process.env[APPROVALS_SHARED_FORMAT_ENV] = 'off'
    const c = await mcpStage(dir, { kind: 'write', path: 'c', content: 'z' })
    expect(await read(c.id)).not.toHaveProperty('formatVersion')
    const mem = memBackend()
    for (const id of [a.id, b.id, c.id]) mem.files.set(`${DIR}/${id}.json`, await readFile(join(dir, '.pending-actions', `${id}.json`), 'utf-8'))
    for (const [id, path] of [[a.id, 'a'], [b.id, 'b'], [c.id, 'c']]) expect(await loadPendingAction(mem, ROOT, id)).toMatchObject({ path })
  })

  it('rollback: a v2 default folder read after the pin is set to 0 still applies, and new records are v1', async () => {
    const b = memBackend()
    const v2 = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'two' })
    process.env[APPROVALS_SHARED_FORMAT_ENV] = '0'
    const v1 = await stagePendingAction(b, ROOT, { kind: 'write', path: 'b.md', content: 'one' })
    expect(raw(b, v1.id)).not.toHaveProperty('formatVersion')
    await applyPendingAction(b, ROOT, v2.id)
    await applyPendingAction(b, ROOT, v1.id)
    expect(b.files.get('/ws/a.md')).toBe('two')
    expect(b.files.get('/ws/b.md')).toBe('one')
    expect([...b.files.keys()].filter((k) => k.startsWith(DIR))).toEqual([])
  })

  it('the minimum reader version guard', () => {
    expect(readsApprovalV2(APPROVAL_V2_MIN_READER_VERSION)).toBe(true)
    expect(readsApprovalV2('0.3.14')).toBe(false)
    expect(readsApprovalV2('0.4.0')).toBe(true)
  })
})

describe('R5: approve by id through the shared approve (trusted_by_conversation)', () => {
  it('a v2 record is applied once and its record removed; a second apply finds nothing', async () => {
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'hello' })
    const done = await applyPendingAction(b, ROOT, id)
    expect(done).toMatchObject({ kind: 'write', path: 'a.md', content: 'hello', id })
    expect(b.files.get('/ws/a.md')).toBe('hello')
    expect(b.files.has(`${DIR}/${id}.json`)).toBe(false)
    await expect(applyPendingAction(b, ROOT, id)).rejects.toThrow(/No pending action staged/)
  })

  it('an edited v2 payload changes the fingerprint and is refused: nothing is written, the record stays', async () => {
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'hello' })
    b.files.set(`${DIR}/${id}.json`, JSON.stringify({ ...raw(b, id), content: 'evil' }))
    await expect(applyPendingAction(b, ROOT, id)).rejects.toThrow(/changed after it was staged/)
    expect(b.files.has('/ws/a.md')).toBe(false)
    expect(b.files.has(`${DIR}/${id}.json`)).toBe(true)
    // the same for a shell command: never run
    const sh = await stagePendingAction(b, ROOT, { kind: 'shell', command: 'ls', cwd: ROOT })
    b.files.set(`${DIR}/${sh.id}.json`, JSON.stringify({ ...raw(b, sh.id), command: 'rm -rf /' }))
    let ran = false
    await expect(applyPendingAction(b, ROOT, sh.id, { executeShell: async () => { ran = true; return { output: '', exitCode: 0, timedOut: false } } })).rejects.toThrow(/changed after it was staged/)
    expect(ran).toBe(false)
  })

  it('a v1 record (no stored fingerprint) is applied only through this explicit call, by id, with the fingerprint computed over its stored payload; an unknown kind is refused', async () => {
    process.env[APPROVALS_SHARED_FORMAT_ENV] = '0'
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'write', path: 'old.md', content: 'v1' })
    // staging a v1 record never applies it, and loading it does not either
    expect(await loadPendingAction(b, ROOT, id)).toMatchObject({ path: 'old.md' })
    expect(b.files.has('/ws/old.md')).toBe(false)
    await applyPendingAction(b, ROOT, id)
    expect(b.files.get('/ws/old.md')).toBe('v1')
    b.files.set(`${DIR}/x1.json`, JSON.stringify({ id: 'x1', stagedAt: '2026-11-01T10:00:00.000Z', kind: 'frobnicate', command: 'ls', cwd: ROOT }))
    await expect(applyPendingAction(b, ROOT, 'x1')).rejects.toThrow(/not a valid pending action/)
    expect(b.files.has(`${DIR}/x1.json`)).toBe(true)
  })

  it('a failed apply keeps the record in place and throws the original error (email transport failure)', async () => {
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'email', to: 'a@b.c', subject: 'Hi', body: 'Text' })
    const before = b.files.get(`${DIR}/${id}.json`)
    await expect(applyPendingAction(b, ROOT, id, { sendEmail: async () => { throw new Error('smtp down') } })).rejects.toThrow('smtp down')
    expect(b.files.get(`${DIR}/${id}.json`)).toBe(before)
    // and it can be approved again
    const ok = await applyPendingAction(b, ROOT, id, { sendEmail: async () => ({ messageId: 'm1' }) as never })
    expect(ok.kind).toBe('email')
    expect(b.files.has(`${DIR}/${id}.json`)).toBe(false)
  })

  it('discard still removes a v2 record without applying it', async () => {
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'write', path: 'a.md', content: 'x' })
    await discardPendingAction(b, ROOT, id)
    expect(b.files.size).toBe(0)
  })
})
