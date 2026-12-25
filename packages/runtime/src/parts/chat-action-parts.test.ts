import { describe, it, expect } from 'vitest'
import type { FsBackend } from '../memory/fs-backend'
import { createChatStagedActions } from './chat-staged-actions'
import { applyStagedRecord } from './chat-staged-apply'
import { createChatUndoLog, undoWorkspaceDiff } from './chat-undo-log'
import { executeEmailTool, executeFileTool, executeShellTool, ToolNotFoundError } from './chat-action-tools'
import { explainShellOutput, recentTranscriptHistory } from './shell-output-reply'
import { isLikelyEmailAddress, switchFromEnv } from './tool-server-support'
import { parseAddressList } from '../mail/mail-send'
import { workspaceRelative } from './workspace-path'
import { workspaceSnapshot } from './file-changes'

const ROOT = '/ws'
function mem(): FsBackend & { files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    async readTextFile(p) { return files.get(p) },
    async writeTextFile(p, c) { files.set(p, c) },
    async removeFile(p) { files.delete(p) },
    async mkdir() {},
    async readDir(dir) {
      const prefix = `${dir}/`
      return [...new Set([...files.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split('/')[0]!))]
    },
    async stat(p) { return files.has(p) ? { isDirectory: false, size: files.get(p)!.length } : undefined },
  }
}

describe('chat staged actions', () => {
  it('stages version 1 bytes by default and version 2 when the switch says so; both are read and applied', async () => {
    const fs = mem()
    let two = false
    const actions = createChatStagedActions({ versionTwo: () => two, newId: () => (two ? 'idtwo' : 'idone'), now: () => new Date('2026-12-09T00:00:00.000Z') })
    await actions.stage(fs, ROOT, { kind: 'write', path: 'a.txt', content: 'x' })
    expect(fs.files.get(`${ROOT}/.pending-actions/idone.json`)).toBe('{"id":"idone","stagedAt":"2026-12-09T00:00:00.000Z","kind":"write","path":"a.txt","content":"x"}')
    two = true
    await actions.stage(fs, ROOT, { kind: 'shell', command: 'ls', cwd: ROOT })
    expect(JSON.parse(fs.files.get(`${ROOT}/.pending-actions/idtwo.json`)!)).toMatchObject({ formatVersion: 2, kind: 'shell', command: 'ls', basis: { trust: 'trusted_by_conversation' } })
    expect(await actions.load(fs, ROOT, 'idone')).toEqual({ id: 'idone', stagedAt: '2026-12-09T00:00:00.000Z', kind: 'write', path: 'a.txt', content: 'x' })
    expect(await actions.apply(fs, ROOT, 'idone', async (r) => r.kind)).toBe('write')
    expect(await actions.load(fs, ROOT, 'idone')).toBeUndefined()
    expect(await actions.apply(fs, ROOT, 'idtwo', async (r) => r.kind)).toBe('shell')
  })

  it('refuses an edited version 2 payload, keeps the record when the run throws, and rejects unsafe ids and other kinds', async () => {
    const fs = mem()
    const actions = createChatStagedActions({ versionTwo: () => true })
    const { id } = await actions.stage(fs, ROOT, { kind: 'write', path: 'a.txt', content: 'as staged' })
    const p = `${ROOT}/.pending-actions/${id}.json`
    fs.files.set(p, fs.files.get(p)!.replace('as staged', 'tampered'))
    await expect(actions.apply(fs, ROOT, id, async () => 1)).rejects.toThrow(/changed after it was staged/)
    const second = await actions.stage(fs, ROOT, { kind: 'write', path: 'b.txt', content: 'b' })
    await expect(actions.apply(fs, ROOT, second.id, async () => { throw new Error('disk full') })).rejects.toThrow('disk full')
    expect(await actions.load(fs, ROOT, second.id)).toBeDefined()
    await expect(actions.load(fs, ROOT, '../x')).rejects.toThrow(/Invalid pending action id/)
    fs.files.set(`${ROOT}/.pending-actions/k.json`, JSON.stringify({ id: 'k', stagedAt: new Date().toISOString(), kind: 'rm', path: '/' }))
    await expect(actions.apply(fs, ROOT, 'k', async () => 1)).rejects.toThrow(/not a valid pending action/)
  })

  it('sweeps only records older than the cap and leaves a corrupt one', async () => {
    const fs = mem()
    const actions = createChatStagedActions({ now: () => new Date('2026-12-01T00:00:00.000Z') })
    const { id } = await actions.stage(fs, ROOT, { kind: 'write', path: 'a', content: 'a' })
    fs.files.set(`${ROOT}/.pending-actions/bad.json`, '{nope')
    expect((await actions.sweep(fs, ROOT, Date.parse('2026-12-01T12:00:00.000Z'))).swept).toEqual([])
    expect((await actions.sweep(fs, ROOT, Date.parse('2026-12-03T00:00:00.000Z'))).swept).toEqual([id])
    expect(fs.files.has(`${ROOT}/.pending-actions/bad.json`)).toBe(true)
  })
})

describe('chat undo log and staged apply', () => {
  it('applies a write with an undo entry, a command from the tree difference, an undo, and an email', async () => {
    const fs = mem()
    fs.files.set(`${ROOT}/a.txt`, 'old')
    const undo = createChatUndoLog({ newId: () => 'u-new' })
    const ports = { undo, outgoingProblem: (_s: string, b: string) => (b.includes('[Name]') ? { message: 'placeholder' } : undefined) }
    const base = { id: 'p1', stagedAt: 'AT' }
    const w = await applyStagedRecord(ports, fs, ROOT, 'p1', { ...base, kind: 'write', path: 'a.txt', content: 'new' })
    expect(w).toMatchObject({ kind: 'write', previousContent: 'old' })
    expect(fs.files.get(`${ROOT}/a.txt`)).toBe('new')
    const [entry] = await undo.list(fs, ROOT)
    expect(entry).toMatchObject({ kind: 'write', path: 'a.txt', previousContent: 'old', undoable: true })
    const s = await applyStagedRecord(ports, fs, ROOT, 'p2', { ...base, id: 'p2', kind: 'shell', command: 'make', cwd: ROOT }, { executeShell: async () => { fs.files.set(`${ROOT}/made.txt`, 'm'); return { output: 'ok', exitCode: 0, timedOut: false } } })
    expect(s).toMatchObject({ kind: 'shell', execution: { exitCode: 0 } })
    const shellEntry = (await undo.list(fs, ROOT)).find((e) => e.kind === 'shell')!
    expect(shellEntry).toMatchObject({ added: ['/ws/made.txt'], undoable: true })
    const plan = undo.revertPlan(shellEntry)!
    await applyStagedRecord(ports, fs, ROOT, 'p3', { ...base, id: 'p3', kind: 'revert', revertedEntryId: shellEntry.id, restore: plan.restore, remove: plan.remove })
    expect(fs.files.has(`${ROOT}/made.txt`)).toBe(false)
    expect(await undo.load(fs, ROOT, shellEntry.id)).toBeUndefined()
    await expect(applyStagedRecord(ports, fs, ROOT, 'p4', { ...base, id: 'p4', kind: 'email', to: 'a@b.co', subject: 's', body: 'Dear [Name]' }, { sendEmail: async () => 1 })).rejects.toThrow('placeholder')
    expect(await applyStagedRecord(ports, fs, ROOT, 'p5', { ...base, id: 'p5', kind: 'email', to: 'a@b.co', subject: 's', body: 'hi', cc: 'c@d.co' }, { sendEmail: async (m) => m })).toMatchObject({ delivery: { to: 'a@b.co', cc: 'c@d.co' } })
  })

  it('a failing undo record does not fail the applied write, and a path outside the workspace is refused', async () => {
    const fs = mem()
    const logged: string[] = []
    const undo = createChatUndoLog()
    const ports = { undo: { ...undo, record: async () => { throw new Error('disk') } }, logError: (m: string) => logged.push(m) }
    await applyStagedRecord(ports, fs, ROOT, 'p', { id: 'p', stagedAt: 'AT', kind: 'write', path: 'a.txt', content: 'x' })
    expect(fs.files.get(`${ROOT}/a.txt`)).toBe('x')
    expect(logged).toHaveLength(1)
    await expect(applyStagedRecord(ports, fs, ROOT, 'q', { id: 'q', stagedAt: 'AT', kind: 'write', path: '../out.txt', content: 'x' })).rejects.toThrow(/outside the workspace/)
  })

  it('keeps one cap across kinds, newest first, and a corrupt file is skipped', async () => {
    const fs = mem()
    const undo = createChatUndoLog({ retain: 3 })
    for (let i = 0; i < 5; i++) await undo.record(fs, ROOT, { id: `e${i}`, appliedActionId: 'a', kind: 'write', path: 'p', previousContent: null, appliedAt: `2026-12-0${i + 1}T00:00:00.000Z`, undoable: true })
    expect((await undo.list(fs, ROOT)).map((e) => e.id)).toEqual(['e4', 'e3', 'e2'])
    await expect(undo.record(fs, ROOT, { id: '../x', appliedActionId: 'a', kind: 'write', path: 'p', previousContent: null, appliedAt: 'A', undoable: true })).rejects.toThrow(/Invalid undo-log entry id/)
    expect(await undo.snapshotBeforeWrite(fs, ROOT, `${ROOT}/none`)).toEqual({ previousContent: null, undoable: true })
    fs.files.set(`${ROOT}/bin`, 'x\u0000')
    expect(await undo.snapshotBeforeWrite(fs, ROOT, `${ROOT}/bin`)).toMatchObject({ undoable: false })
    const before = await workspaceSnapshot(fs, ROOT)
    fs.files.set(`${ROOT}/new.txt`, 'n')
    expect(undoWorkspaceDiff(before, await workspaceSnapshot(fs, ROOT))).toMatchObject({ added: ['/ws/new.txt'], modified: [], deleted: [] })
  })
})

describe('chat action tools', () => {
  const stage = async (_b: FsBackend, _r: string, p: unknown) => ({ id: `staged:${(p as { kind: string }).kind}` })
  it('reads, lists, keeps the final newline and stages a write', async () => {
    const fs = mem()
    fs.files.set(`${ROOT}/a.txt`, 'one\n')
    const ctx = { backend: fs, workspaceRoot: ROOT }
    expect(await executeFileTool(ctx, stage, 'read_file', { path: 'a.txt' })).toEqual({ kind: 'text', text: 'one\n' })
    await expect(executeFileTool(ctx, stage, 'read_file', { path: 'none' })).rejects.toBeInstanceOf(ToolNotFoundError)
    expect(await executeFileTool(ctx, stage, 'list_directory', { path: '.' })).toEqual({ kind: 'text', text: 'a.txt' })
    expect(await executeFileTool(ctx, stage, 'write_file', { path: 'a.txt', content: 'uno' })).toEqual({ kind: 'staged_write', id: 'staged:write', path: 'a.txt', content: 'uno\n' })
    await expect(executeFileTool(ctx, stage, 'write_file', { path: '/etc/x', content: 'x' })).rejects.toThrow(/outside the workspace/)
    await expect(executeFileTool(ctx, stage, 'nope', {})).rejects.toThrow('Unknown file tool: nope')
  })
  it('stages a command with its resolved cwd and an email after the argument checks', async () => {
    const ctx = { backend: mem(), workspaceRoot: ROOT }
    expect(await executeShellTool(ctx, stage, 'run_shell_command', { command: 'ls', cwd: 'sub' })).toEqual({ kind: 'staged_shell', id: 'staged:shell', command: 'ls', cwd: '/ws/sub' })
    await expect(executeShellTool(ctx, stage, 'run_shell_command', { command: 'ls', cwd: '../..' })).rejects.toThrow(/outside the workspace/)
    class Bad extends Error {}
    const ports = { invalid: (m: string) => new Bad(m), isAddress: isLikelyEmailAddress, outgoingProblem: () => undefined }
    expect(await executeEmailTool(ctx, stage, ports, 'send_email', { to: 'a@b.co', subject: 's', body: 'b' })).toMatchObject({ kind: 'staged_email', id: 'staged:email' })
    await expect(executeEmailTool(ctx, stage, ports, 'send_email', { to: 'nope', subject: 's', body: 'b' })).rejects.toBeInstanceOf(Bad)
    await expect(executeEmailTool(ctx, stage, ports, 'send_email', { to: 'a@b.co', subject: 's', body: 'b', cc: 'zz' })).rejects.toThrow('"cc" is not a valid email address: zz')
  })
})

describe('shell output reply', () => {
  const ports = (over: Partial<Parameters<typeof explainShellOutput>[0]> = {}): Parameters<typeof explainShellOutput>[0] => ({
    networkDenied: true,
    looksLikeNetworkRequest: (c) => c.startsWith('curl'),
    markNetworkDenied: () => {},
    detectInjection: async () => ({ flagged: false }),
    history: async () => [],
    callModel: async () => 'In short: done.',
    looksLikeToolCall: (t) => t.includes('<tool_call>'),
    systemPrompt: 'SYS',
    ...over,
  })
  const ctx = { sessionId: 's', transcriptKey: 't', userMessage: 'run it', durationMs: 20, continuing: false, usage: () => {} }
  it('uses the synthesis, falls back to the raw output, and tags the transcript', async () => {
    const applied = { command: 'ls', execution: { output: 'a.txt', exitCode: 0 } }
    const ok = await explainShellOutput(ports(), applied, ctx)
    expect(ok.reply).toBe('In short: done.')
    expect(ok.rawResult).toContain('a.txt')
    const raw = await explainShellOutput(ports({ callModel: async () => { throw new Error('down') } }), applied, ctx)
    expect(raw.reply).toBe(raw.rawResult)
    expect(raw.transcriptContent).toContain('<untrusted_external_content>')
    const leaked = await explainShellOutput(ports({ callModel: async () => '<tool_call>x</tool_call>' }), applied, ctx)
    expect(leaked.reply).toBe(leaked.rawResult)
    const continuing = await explainShellOutput(ports({ callModel: async () => { throw new Error('must not be called') } }), applied, { ...ctx, continuing: true })
    expect(continuing.reply).toBe(continuing.rawResult)
  })
  it('notes the containment of a request-looking command and marks the session once', async () => {
    const marked: string[] = []
    const r = await explainShellOutput(ports({ markNetworkDenied: (s) => marked.push(s) }), { command: 'curl x', execution: { output: '403' } }, { ...ctx, continuing: true })
    expect(r.reply).toContain('network-containment note')
    expect(marked).toEqual(['s'])
  })
  it('history drops the message being answered and keeps the last turns', () => {
    const t = [{ role: 'system', content: 's' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'now' }]
    expect(recentTranscriptHistory(t, 'now')).toEqual([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }])
    expect(recentTranscriptHistory(t, 'other', 2)).toEqual([{ role: 'assistant', content: 'b' }, { role: 'user', content: 'now' }])
  })
})

describe('tool server support', () => {
  it('reads a switch from the first variable that is set', () => {
    expect(switchFromEnv({}, ['A', 'B'], true)).toBe(true)
    expect(switchFromEnv({ A: ' ', B: 'off' }, ['A', 'B'], true)).toBe(false)
    expect(switchFromEnv({ A: 'YES', B: '0' }, ['A', 'B'], false)).toBe(true)
    expect(switchFromEnv({ A: 'maybe' }, ['A'], true)).toBe(false)
  })
  it('checks addresses and relative paths', () => {
    expect(isLikelyEmailAddress(' a@b.co ')).toBe(true)
    expect(isLikelyEmailAddress('a@b')).toBe(false)
    expect(workspaceRelative('/ws/', '/ws//a//b')).toBe('a/b')
    expect(workspaceRelative('/ws', './x')).toBe('x')
  })
})

describe('one rule for an address at staging and at sending', () => {
  it.each(['a@x.org,bob', 'a@x.org.', 'a@.x.org', '<a@x.org>', 'a\t@x.org', 'a@x.org;b@y.org'])('staging and the sender both refuse %j', (value) => {
    expect(isLikelyEmailAddress(value)).toBe(false)
    expect(() => parseAddressList(value)).toThrow(/not a valid email address/)
  })
})

describe('switchFromEnv', () => {
  it('reads "enabled" as on, as the other switches do', () => {
    expect(switchFromEnv({ A: 'enabled' }, ['A'], false)).toBe(true)
  })
})
