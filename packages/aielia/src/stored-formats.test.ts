// Pins the on-disk formats of Chat's pending actions (`.pending-actions/<id>.json`) and undo log (`.undo-log/<id>.json`).
// Share-or-keep (2026-12-02): these stay Chat's own, see the header of action-snapshot.ts. The fixtures are literal
// strings of the shapes real sessions have on disk; any change to what is written or read fails here first, because the
// claude-cli MCP server (file-tools-mcp-server.mjs, plain .mjs) writes the same pending records and old sessions hold both.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FsBackend } from '@buildaharness/runtime'
import { stagePendingAction, loadPendingAction, discardPendingAction, sweepAbandonedPendingActions } from './file-tools.js'
import { recordUndoLogEntry, loadUndoLogEntry, listUndoLogEntries, buildRevertPlan, type UndoLogEntry } from './action-snapshot.js'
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
// R4: the shared format v2 is the default. These pins are the v1 bytes, so they run with the operator pin that switches v2 off
// (the v2 bytes are pinned in approvals-shared-format.test.ts). This is the only change to this file.
const PIN = 'ASSISTANT_SHARED_APPROVAL_FORMAT'
let savedPin: string | undefined
beforeEach(() => { savedPin = process.env[PIN]; process.env[PIN] = '0' })
afterEach(() => { if (savedPin === undefined) delete process.env[PIN]; else process.env[PIN] = savedPin })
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
  writeUndoable: `{"id":"u1","appliedActionId":"w1","kind":"write","path":"a.md","appliedAt":"${AT}","undoable":true,"previousContent":"old"}`,
  writeCreated: `{"id":"u2","appliedActionId":"w2","kind":"write","path":"n.md","appliedAt":"${AT}","undoable":true,"previousContent":null}`,
  writeNot: `{"id":"u3","appliedActionId":"w3","kind":"write","path":"b.bin","appliedAt":"${AT}","undoable":false,"reason":"binary file"}`,
  shellUndoable: `{"id":"u4","appliedActionId":"s1","kind":"shell","command":"make","appliedAt":"${AT}","undoable":true,"added":["out.txt"],"modified":[{"path":"m.txt","previousContent":"m0"}],"deleted":[{"path":"d.txt","previousContent":"d0"}],"unsnapshottableChanges":[]}`,
  shellNot: `{"id":"u5","appliedActionId":"s2","kind":"shell","command":"find /","appliedAt":"${AT}","undoable":false,"reason":"workspace too large to snapshot"}`,
}

describe('pending-action files', () => {
  it('reads every fixture shape back unchanged', async () => {
    const b = memBackend()
    for (const [name, json] of Object.entries(PENDING)) {
      const id = (JSON.parse(json) as { id: string }).id
      b.files.set(`${ROOT}/.pending-actions/${id}.json`, json)
      expect(await loadPendingAction(b, ROOT, id), name).toEqual(JSON.parse(json))
    }
  })

  it('stages a record as one JSON file with exactly id, stagedAt, then the payload fields', async () => {
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'email', to: 'a@b.c', subject: 'Hi', body: 'Text' })
    expect([...b.files.keys()]).toEqual([`${ROOT}/.pending-actions/${id}.json`])
    const raw = b.files.get(`${ROOT}/.pending-actions/${id}.json`)!
    const rec = JSON.parse(raw) as Record<string, unknown>
    expect(Object.keys(rec)).toEqual(['id', 'stagedAt', 'kind', 'to', 'subject', 'body'])
    expect(rec.id).toBe(id)
    expect(new Date(rec.stagedAt as string).toISOString()).toBe(rec.stagedAt)
    expect(raw).toBe(JSON.stringify(rec)) // compact, no pretty printing
  })

  it('has no claim files or other siblings: apply and discard only ever delete <id>.json', async () => {
    const b = memBackend()
    const { id } = await stagePendingAction(b, ROOT, { kind: 'shell', command: 'x', cwd: ROOT })
    await discardPendingAction(b, ROOT, id)
    expect(b.files.size).toBe(0)
  })

  it('rejects ids that could leave the folder', async () => {
    await expect(loadPendingAction(memBackend(), ROOT, '../x')).rejects.toThrow(/Invalid pending action id/)
  })

  it('sweeps only json records older than the limit and leaves corrupt ones', async () => {
    const b = memBackend()
    b.files.set(`${ROOT}/.pending-actions/w1.json`, PENDING.write!)
    b.files.set(`${ROOT}/.pending-actions/bad.json`, '{nope')
    b.files.set(`${ROOT}/.pending-actions/w1.claimed`, PENDING.write!)
    const { swept } = await sweepAbandonedPendingActions(b, ROOT, Date.parse(AT) + 365 * 86400_000)
    expect(swept).toEqual(['w1'])
    expect(b.files.has(`${ROOT}/.pending-actions/bad.json`)).toBe(true)
    expect(b.files.has(`${ROOT}/.pending-actions/w1.claimed`)).toBe(true)
  })

  it('the MCP server writes the same shape, chaining with nextPendingActionId and chainedFrom', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pinned-'))
    const first = await mcpStage(dir, { kind: 'write', path: 'a', content: 'x' })
    const second = await mcpStage(dir, { kind: 'shell', command: 'pwd', cwd: dir })
    const names = (await readdir(join(dir, '.pending-actions'))).sort()
    expect(names).toEqual([`${first.id}.json`, `${second.id}.json`].sort())
    const head = JSON.parse(await readFile(join(dir, '.pending-actions', `${first.id}.json`), 'utf-8')) as Record<string, unknown>
    const tail = JSON.parse(await readFile(join(dir, '.pending-actions', `${second.id}.json`), 'utf-8')) as Record<string, unknown>
    expect(Object.keys(head).sort()).toEqual(['content', 'id', 'kind', 'nextPendingActionId', 'path', 'stagedAt'])
    expect(head.nextPendingActionId).toBe(second.id)
    expect(Object.keys(tail).sort()).toEqual(['chainedFrom', 'command', 'cwd', 'id', 'kind', 'stagedAt'])
    expect(tail.chainedFrom).toBe(true)
    // and the app side reads what the MCP side wrote
    const b = memBackend()
    b.files.set(`${dir}/.pending-actions/${first.id}.json`, await readFile(join(dir, '.pending-actions', `${first.id}.json`), 'utf-8'))
    expect(await loadPendingAction(b, dir, first.id)).toMatchObject({ kind: 'write', nextPendingActionId: second.id })
  })
})

describe('undo-log files', () => {
  it('reads every fixture shape back unchanged and lists newest first', async () => {
    const b = memBackend()
    for (const json of Object.values(UNDO)) {
      const e = JSON.parse(json) as UndoLogEntry
      b.files.set(`${ROOT}/.undo-log/${e.id}.json`, json)
      expect(await loadUndoLogEntry(b, ROOT, e.id)).toEqual(e)
    }
    b.files.set(`${ROOT}/.undo-log/u0.json`, UNDO.writeUndoable!.replace('"u1"', '"u0"').replace(AT, '2026-12-01T00:00:00.000Z'))
    expect((await listUndoLogEntries(b, ROOT))[0]!.id).toBe('u0')
  })

  it('writes an entry as compact JSON under <id>.json, byte for byte as the fixture', async () => {
    for (const json of Object.values(UNDO)) {
      const b = memBackend()
      const e = JSON.parse(json) as UndoLogEntry
      await recordUndoLogEntry(b, ROOT, e)
      expect([...b.files.entries()]).toEqual([[`${ROOT}/.undo-log/${e.id}.json`, json]])
    }
  })

  it('keeps the newest 20 entries', async () => {
    const b = memBackend()
    for (let i = 0; i < 22; i++) {
      const e = JSON.parse(UNDO.writeUndoable!) as UndoLogEntry
      await recordUndoLogEntry(b, ROOT, { ...e, id: `x${i}`, appliedAt: `2026-11-01T10:00:${String(i).padStart(2, '0')}.000Z` } as UndoLogEntry)
    }
    expect(b.files.size).toBe(20)
    expect(b.files.has(`${ROOT}/.undo-log/x0.json`)).toBe(false)
    expect(b.files.has(`${ROOT}/.undo-log/x21.json`)).toBe(true)
  })

  it('derives the revert plan from the entry shapes', () => {
    const plan = (k: string) => buildRevertPlan(JSON.parse(UNDO[k]!) as UndoLogEntry)
    expect(plan('writeUndoable')).toEqual({ restore: [{ path: 'a.md', content: 'old' }], remove: [] })
    expect(plan('writeCreated')).toEqual({ restore: [], remove: ['n.md'] })
    expect(plan('shellUndoable')).toEqual({ restore: [{ path: 'm.txt', content: 'm0' }, { path: 'd.txt', content: 'd0' }], remove: ['out.txt'] })
    expect(plan('writeNot')).toBeUndefined()
    expect(plan('shellNot')).toBeUndefined()
  })
})
