/**
 * The desktop executor contract of the shared approve flow, driven through the real file tools and approve step: staging asks the
 * host for the id, applying hands the host that id and nothing else, and the page's own backend never writes the file.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { FsBackend } from '@buildaharness/runtime'
import { applyPendingAction, classifyError, discardPendingAction, executeFileTool, loadPendingAction, stagePendingAction } from '@buildaharness/aielia'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))

const { createTauriActionHost } = await import('./tauri-action-host')

const files = new Map<string, string>()
const backend: FsBackend = {
  async readTextFile(path) { return files.get(path) },
  async writeTextFile(path, contents) {
    if (!/\/\.(pending-actions|undo-log)\//.test(path)) throw new Error(`the page may not write ${path}`)
    files.set(path, contents)
  },
  async removeFile(path) { files.delete(path) },
  async mkdir() {},
  async readDir(path) { return [...files.keys()].filter((f) => f.startsWith(`${path}/`)).map((f) => f.slice(path.length + 1)) },
}
const hosted = { ...backend, actionHost: createTauriActionHost({ shellTimeoutMs: 5000 }) }

/** The Rust side: what it keeps, what the user answers, and what it carried out. */
const kept = new Map<string, Record<string, unknown>>()
const done: Record<string, unknown>[] = []
let answer = true
let next = 0

beforeEach(() => {
  files.clear()
  kept.clear()
  done.length = 0
  answer = true
  next = 0
  invokeMock.mockReset()
  invokeMock.mockImplementation(async (command: string, args: { action?: Record<string, unknown>; id?: string }) => {
    if (command === 'stage_action') {
      const id = `host-${++next}`
      kept.set(id, args.action!)
      return id
    }
    if (command === 'discard_action') return void kept.delete(args.id!)
    const action = kept.get(args.id!)
    if (!action) throw `unknown_action: no staged action with id "${args.id}"`
    if (!answer) throw 'declined_by_user: You declined it in the system dialog, so the file was not written.'
    done.push(action)
    kept.delete(args.id!)
    return action.kind === 'shell' ? { output: 'ran', exit_code: 0, timed_out: false, duration_ms: 40 } : null
  })
})

describe('approval owned by the host', () => {
  it('stages a write with the host and applies it by the id alone', async () => {
    const staged = await executeFileTool({ backend: hosted, workspaceRoot: '/ws' }, 'write_file', { path: 'a.txt', content: 'hi' })
    expect(staged).toMatchObject({ kind: 'staged_write', id: 'host-1' })
    expect(await applyPendingAction(hosted, '/ws', 'host-1')).toMatchObject({ kind: 'write', path: 'a.txt' })
    expect(invokeMock).toHaveBeenCalledWith('execute_action', { id: 'host-1', timeoutMs: 5000 })
    expect(done).toEqual([{ kind: 'write', path: 'a.txt', content: 'hi' }])
    expect(files.has('/ws/a.txt')).toBe(false)
    expect(await loadPendingAction(hosted, '/ws', 'host-1')).toBeUndefined()
  })

  it('keeps the action pending when the user says no in the dialog', async () => {
    const { id } = await stagePendingAction(hosted, '/ws', { kind: 'write', path: 'a.txt', content: 'hi' })
    answer = false
    const error = await applyPendingAction(hosted, '/ws', id).catch((e: unknown) => e)
    // Not "Something went wrong": the person is told what they did, and may be asked again.
    expect(classifyError(error)).toEqual({ message: 'You declined it in the system dialog, so the file was not written.', retryable: true })
    expect(await loadPendingAction(hosted, '/ws', id)).toBeDefined()
    expect(done).toEqual([])
  })

  it('runs a command and an undo through the host', async () => {
    const shell = await stagePendingAction(hosted, '/ws', { kind: 'shell', command: 'ls', cwd: '/ws' })
    expect(await applyPendingAction(hosted, '/ws', shell.id)).toMatchObject({ execution: { output: 'ran', exitCode: 0, timedOut: false, durationMs: 40 } })
    const revert = await stagePendingAction(hosted, '/ws', { kind: 'revert', revertedEntryId: 'e1', restore: [{ path: 'a.txt', content: 'old' }], remove: ['b.txt'] })
    await applyPendingAction(hosted, '/ws', revert.id)
    expect(done[1]).toMatchObject({ kind: 'revert', restore: [{ path: 'a.txt', content: 'old' }], remove: ['b.txt'] })
  })

  it('registers a record the host did not see (an earlier version) before running it, so it is confirmed too', async () => {
    const { id } = await stagePendingAction(backend, '/ws', { kind: 'write', path: 'old.txt', content: 'x' })
    await applyPendingAction(hosted, '/ws', id)
    expect(done).toEqual([{ kind: 'write', path: 'old.txt', content: 'x' }])
  })

  it('drops the host copy when an action is declined, and leaves email to its transport', async () => {
    const { id } = await stagePendingAction(hosted, '/ws', { kind: 'write', path: 'a.txt', content: 'hi' })
    await discardPendingAction(hosted, '/ws', id)
    expect(kept.size).toBe(0)
    await stagePendingAction(hosted, '/ws', { kind: 'email', to: 'a@b.co', subject: 's', body: 'b' })
    expect(kept.size).toBe(0)
  })
})
