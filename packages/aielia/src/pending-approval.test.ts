// A request waiting for a yes is shown again from its staged record after the conversation is left, approves once, and is never offered
// when stale or answered.
import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, type FsBackend, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { loadPendingAction } from './file-tools.js'
import { DROPPED_APPROVAL_NOTE, INTERRUPTED_APPROVAL_NOTE } from './pending-approval.js'

const ROOT = '/workspace'
const fsBackend = (): FsBackend & { files: Map<string, string> } => {
  const files = new Map<string, string>()
  return {
    files,
    readTextFile: async (p) => files.get(p),
    writeTextFile: async (p, c) => void files.set(p, c),
    removeFile: async (p) => void files.delete(p),
    mkdir: async () => {},
    readDir: async (p) => [...files.keys()].filter((k) => k.startsWith(`${p}/`)).map((k) => k.slice(p.length + 1)),
  }
}

const writing = (): ILLMClient =>
  createScriptedLLMClient({ responses: [{ content: '', toolCalls: [{ id: 't1', name: 'write_file', input: { path: 'a.md', content: 'hello' } }] }, 'Written.'] })

async function staged(oneLoopMode: 'enabled' | 'disabled' = 'enabled') {
  const memory = new InMemoryAdapter({ scope: 'thread', namespace: `pending-${Math.random()}` })
  const backend = fsBackend()
  const build = () => new PersonalAssistant({ llmClient: writing(), memory, fileTools: { backend, workspaceRoot: ROOT }, oneLoopMode })
  const first = build()
  const result = await first.turn('Write a.md with hello', { sessionId: 's' })
  expect(result.status).toBe('needs_approval')
  return { memory, backend, build, first, id: result.pendingActionId! }
}

describe('a waiting approval of a reopened conversation', () => {
  it.each(['enabled', 'disabled'] as const)('is shown from the staged record and approving it writes exactly that, once (one loop %s)', async (mode) => {
    const { memory, backend, id } = await staged(mode)
    const again = new PersonalAssistant({ llmClient: createScriptedLLMClient({ responses: ['Written.'], streamChunks: ['Written.'] }), memory, fileTools: { backend, workspaceRoot: ROOT }, oneLoopMode: mode })
    const view = await again.getPendingApproval('s')
    expect(view).toMatchObject({ status: 'pending', pendingActionId: id, pendingActionKind: 'write', userMessage: 'Write a.md with hello' })
    expect(view?.status === 'pending' && view.reason).toContain('Proposes writing to "a.md"')
    expect(view?.status === 'pending' && view.reason).toContain('hello')
    expect(backend.files.has(`${ROOT}/a.md`)).toBe(false)
    expect(await again.getPendingApproval('s')).toEqual(view)
    await again.turn('Write a.md with hello', { sessionId: 's', approved: true, pendingActionId: id })
    expect(backend.files.get(`${ROOT}/a.md`)).toBe('hello')
    expect(await again.getPendingApproval('s')).toBeUndefined()
    expect(await again.turn('Write a.md with hello', { sessionId: 's', approved: true, pendingActionId: id })).toMatchObject({ status: 'ok', approvalRefused: 'approved' })
  })

  it('is not offered after a decline, and belongs only to its own conversation', async () => {
    const { backend, build, id } = await staged()
    expect(await build().getPendingApproval('other')).toBeUndefined()
    const again = build()
    await again.turn('Write a.md with hello', { sessionId: 's', approved: false, pendingActionId: id })
    expect(await again.getPendingApproval('s')).toBeUndefined()
    expect(backend.files.has(`${ROOT}/a.md`)).toBe(false)
  })

  it('is dropped, with a note and its record removed, once the conversation went on; the note goes with the next message', async () => {
    const { memory, backend, build, id } = await staged()
    const later = new PersonalAssistant({ llmClient: createScriptedLLMClient({ responses: ['Hi.', 'Hi again.'] }), memory, fileTools: { backend, workspaceRoot: ROOT } })
    await later.turn('hello there', { sessionId: 's' })
    expect(await build().getPendingApproval('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE })
    expect(await build().getPendingApproval('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE })
    expect(await loadPendingAction(backend, ROOT, id)).toBeUndefined()
    await later.turn('and again', { sessionId: 's' })
    expect(await later.getPendingApproval('s')).toBeUndefined()
  })

  it('is never offered again once approved, even when the app stopped before finishing', async () => {
    const { memory, build } = await staged()
    const mark = (await memory.get('pending-approval:s')) as object
    await memory.set('pending-approval:s', { ...mark, answered: 'yes' })
    expect(await build().getPendingApproval('s')).toEqual({ status: 'dropped', note: INTERRUPTED_APPROVAL_NOTE })
  })

  it('is dropped when its record is gone or a day old', async () => {
    const gone = await staged()
    gone.backend.files.delete(`${ROOT}/.pending-actions/${gone.id}.json`)
    expect(await gone.build().getPendingApproval('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE })
    const old = await staged()
    const mark = (await old.memory.get('pending-approval:s')) as { stagedAt: number }
    await old.memory.set('pending-approval:s', { ...mark, stagedAt: mark.stagedAt - 25 * 3600_000 })
    expect(await old.build().getPendingApproval('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE })
  })

  it('goes with /undo and with a cleared conversation, without a note', async () => {
    const undone = await staged()
    await undone.first.undoLastTurn('s')
    expect(await undone.build().getPendingApproval('s')).toBeUndefined()
    const cleared = await staged()
    await cleared.first.deleteConversation('s')
    expect(await cleared.build().getPendingApproval('s')).toBeUndefined()
  })
})

describe('a waiting approval and another conversation', () => {
  it('leaves the next conversation to stage its own request', async () => {
    const { memory, backend } = await staged()
    const later = new PersonalAssistant({ llmClient: writing(), memory, fileTools: { backend, workspaceRoot: ROOT } })
    expect((await later.turn('Write a.md with hello', { sessionId: 't' })).status).toBe('needs_approval')
    expect((await later.getPendingApproval('s'))?.status).toBe('pending')
    expect((await later.getPendingApproval('t'))?.status).toBe('pending')
  })
})
