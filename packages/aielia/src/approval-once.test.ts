// One execution per staged action when two assistants (two tabs, two terminals) share one store: the second answer is told what became
// of the request, opening the chat mid-answer changes nothing, and an unfinished claim is never run again.
import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, createFileLock, webLocksClaim, type ClaimLock, type FsBackend, type LockFiles } from '@buildaharness/runtime'
import { PersonalAssistant, type PersonalAssistantOptions } from './assistant.js'
import { createScriptedLLMClient, type ScriptedLLMClientScript } from './scripted-llm-client.js'
import { memoryFsBackend } from './external-tools.js'
import { APPROVAL_REFUSALS, BUSY_APPROVAL_NOTE, DROPPED_APPROVAL_NOTE, FAILED_BEFORE_WARNING, INTERRUPTED_APPROVAL_NOTE, OPEN_ELSEWHERE_NOTE } from './pending-approval.js'

/** A tool server whose calls can be held open and made to fail. */
function toolServer() {
  const calls: string[] = []
  let hold: Promise<void> | undefined
  let fail = false
  const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
    const m = JSON.parse(init?.body ?? '{}') as { id?: number; method: string; params?: { arguments?: { text?: string } } }
    if (m.id === undefined) return new Response(null, { status: 202 })
    if (m.method === 'tools/call') {
      calls.push(m.params!.arguments!.text!)
      await hold
      if (fail) throw new TypeError('connection lost')
    }
    const result = m.method === 'tools/call' ? { content: [{ type: 'text', text: 'saved.' }] } : { protocolVersion: '2025-06-18' }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return {
    calls,
    fetchImpl,
    holdCalls(): () => void {
      let release = (): void => {}
      hold = new Promise<void>((r) => (release = r))
      return release
    },
    failing: (on: boolean) => void (fail = on),
  }
}

const call = (text: string) => ({ content: '', toolCalls: [{ id: `t-${text}`, name: 'ext_0_0_add_note', input: { text } }] })
const MESSAGE = 'please add note one'

async function staged(options: { lock?: () => ClaimLock; script?: ScriptedLLMClientScript } = {}) {
  const server = toolServer()
  const memory = new InMemoryAdapter({ scope: 'thread', namespace: `once-${Math.random()}` })
  const backend = memoryFsBackend(memory)
  const tab = (script: ScriptedLLMClientScript = { responses: ['Noted.', 'Noted.', 'Noted.'], streamChunks: ['Noted.'] }, more: Partial<PersonalAssistantOptions> = {}) =>
    new PersonalAssistant({
      llmClient: createScriptedLLMClient(script),
      memory,
      externalTools: { servers: [{ id: 'n', name: 'notes', url: 'https://notes.example', tools: [{ name: 'add_note', description: 'Adds a note', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }], backend, workspaceRoot: '/tools', fetch: server.fetchImpl },
      ...(options.lock ? { actionLock: options.lock() } : {}),
      ...more,
    })
  const first = tab(options.script ?? { responses: [call('one'), 'Noted.'], streamChunks: ['Noted.'] })
  const result = await first.turn(MESSAGE, { sessionId: 's' })
  expect(result).toMatchObject({ status: 'needs_approval', pendingActionKind: 'external' })
  const id = result.pendingActionId!
  const answer = (who: PersonalAssistant, approved: boolean) => who.turn(MESSAGE, { sessionId: 's', approved, pendingActionId: id })
  return { server, memory, backend, tab, first, id, answer }
}

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((r) => setTimeout(r, 5))
  expect(done()).toBe(true)
}

describe('one execution per staged action', () => {
  it('two assistants approving at once make one call', async () => {
    const { server, tab, first, answer } = await staged()
    const other = tab()
    const release = server.holdCalls()
    const a = answer(first, true)
    const b = answer(other, true)
    expect(await b).toMatchObject({ status: 'ok', approvalRefused: 'in_progress', reply: APPROVAL_REFUSALS.in_progress })
    release()
    expect(await a).toMatchObject({ status: 'ok' })
    expect(server.calls).toEqual(['one'])
    expect(await answer(other, true)).toMatchObject({ approvalRefused: 'approved' })
    expect(await answer(other, false)).toMatchObject({ approvalRefused: 'approved' })
    expect(server.calls).toEqual(['one'])
  })

  it('a double answer from one assistant makes one call', async () => {
    const { server, first, answer } = await staged()
    const both = await Promise.all([answer(first, true), answer(first, true)])
    expect(both.filter((r) => r.approvalRefused)).toHaveLength(1)
    expect(server.calls).toEqual(['one'])
  })

  it('deny and approve at once: whichever claims first decides, and the other is told', async () => {
    for (const denyFirst of [true, false]) {
      const { server, tab, first, answer } = await staged()
      const other = tab()
      const [one, two] = await Promise.all([answer(first, !denyFirst), answer(other, denyFirst)])
      const refused = [one, two].filter((r) => r.approvalRefused)
      expect(refused).toHaveLength(1)
      expect(server.calls.length).toBeLessThanOrEqual(1)
      const later = await answer(tab(), true)
      expect(later.approvalRefused).toBe(server.calls.length ? 'approved' : 'declined')
      expect(server.calls.length).toBeLessThanOrEqual(1)
    }
  })

  it('opening the chat while the answer is carried out says so and drops nothing, and a failure can then be approved again', async () => {
    const { server, tab, first, id, answer, memory } = await staged()
    server.failing(true)
    const release = server.holdCalls()
    const a = answer(first, true)
    await until(() => server.calls.length === 1)
    const other = tab()
    expect(await other.getPendingApproval('s')).toEqual({ status: 'busy', note: BUSY_APPROVAL_NOTE })
    expect(await memory.get(`file:/tools/.pending-actions/${id}.json`)).toBeDefined()
    release()
    await expect(a).rejects.toThrow()
    server.failing(false)
    // The card left open in the other window was not told about the failure: it is, and nothing is called.
    expect(await answer(other, true)).toMatchObject({ approvalRefused: 'failed_elsewhere' })
    expect(server.calls).toHaveLength(1)
    const view = await other.getPendingApproval('s')
    expect(view).toMatchObject({ status: 'pending', pendingActionId: id })
    expect(view?.status === 'pending' && view.reason).toContain(FAILED_BEFORE_WARNING)
    await answer(other, true)
    expect(server.calls).toHaveLength(2)
    expect(await answer(first, true)).toMatchObject({ approvalRefused: 'approved' })
  })

  it('the one who saw the failure may try again at once', async () => {
    const { server, first, answer } = await staged()
    server.failing(true)
    await expect(answer(first, true)).rejects.toThrow()
    server.failing(false)
    expect(await answer(first, true)).toMatchObject({ status: 'ok' })
    expect(server.calls).toHaveLength(2)
  })

  it('a claim left unfinished (the tab closed mid-answer) is never run again', async () => {
    const { server, memory, tab, id, answer } = await staged()
    await memory.set(`action-claim:${id}`, { status: 'claimed', approved: true })
    expect(await answer(tab(), true)).toMatchObject({ approvalRefused: 'interrupted', reply: INTERRUPTED_APPROVAL_NOTE })
    expect(await tab().getPendingApproval('s')).toEqual({ status: 'dropped', note: INTERRUPTED_APPROVAL_NOTE })
    expect(await answer(tab(), true)).toMatchObject({ approvalRefused: 'dropped' })
    expect(server.calls).toEqual([])
  })

  it('a failure after the action was carried out never offers it again', async () => {
    const { server, tab, first, answer } = await staged({ script: { responses: [call('one')], streamChunks: [] } })
    await answer(first, true).catch(() => undefined)
    expect((await answer(tab(), true)).approvalRefused).toBe('approved')
    expect(server.calls).toEqual(['one'])
  })

  it('a chained approval (the next step of the same request) is claimed by itself', async () => {
    const { server, tab, first, id, answer } = await staged({ script: { responses: [call('one'), call('two'), 'Noted both.'], streamChunks: ['Noted both.'] } })
    const next = await answer(first, true)
    expect(next.status).toBe('needs_approval')
    const second = next.pendingActionId!
    expect(second).not.toBe(id)
    const other = tab()
    expect(await answer(other, true)).toMatchObject({ approvalRefused: 'approved' })
    const both = await Promise.all([first, other].map((who) => who.turn(MESSAGE, { sessionId: 's', approved: true, pendingActionId: second })))
    expect(both.filter((r) => r.approvalRefused)).toHaveLength(1)
    expect(server.calls).toEqual(['one', 'two'])
  })

  it('without Web Locks nothing is approved, and declining still works', async () => {
    const { server, first, answer } = await staged({ lock: () => webLocksClaim(undefined) })
    // Holds only where the runtime itself has no Web Locks (Node 22, the CI version).
    if (!(globalThis as { navigator?: { locks?: unknown } }).navigator?.locks) {
      expect(await answer(first, true)).toMatchObject({ approvalRefused: 'no_lock' })
      expect(server.calls).toEqual([])
      expect(await answer(first, false)).toMatchObject({ status: 'ok' })
      expect((await answer(first, false)).approvalRefused).toBe('declined')
    }
  })

  it('an undo card and a batch confirmation are answered once too', async () => {
    const { tab, memory, backend } = await staged()
    const files = { backend, workspaceRoot: '/tools' }
    const undo = () => tab(undefined, { fileTools: files })
    await backend.writeTextFile('/tools/.pending-actions/u1.json', JSON.stringify({ id: 'u1', kind: 'revert', revertedEntryId: 'x', restore: [{ path: 'a.md', content: 'before' }], remove: [], stagedAt: new Date().toISOString() }))
    const undone = await Promise.all([undo(), undo()].map((who) => who.turn('', { sessionId: 'u', approved: true, pendingActionId: 'u1' })))
    expect(undone.filter((r) => r.approvalRefused)).toHaveLength(1)
    expect(await backend.readTextFile('/tools/a.md')).toBe('before')

    await memory.set('batch-pending:b1', { sessionId: 'b', userMessage: 'research', systemPrompt: '', probedResults: [{ item: 'x', content: 'found' }], remainingItems: ['y'], projectedTotal: 2 })
    const batch = await Promise.all([tab(), tab()].map((who) => who.turn('research', { sessionId: 'b', approved: false, pendingActionId: 'b1' })))
    expect(batch.filter((r) => r.approvalRefused)).toHaveLength(1)
    expect((await tab().turn('research', { sessionId: 'b', approved: true, pendingActionId: 'b1' })).approvalRefused).toBe('declined')
  })

  it('two processes over one folder lock file claim one at a time', async () => {
    const files = new Map<string, string>()
    const folder: LockFiles = {
      readTextFile: async (p) => files.get(p),
      writeTextFile: async (p, c) => void files.set(p, c),
      removeFile: async (p) => void files.delete(p),
      mkdir: async () => {},
      readDir: async () => [],
      createTextFile: async (p, c) => (files.has(p) ? false : (files.set(p, c), true)),
    } satisfies FsBackend as LockFiles
    const { server, tab, answer } = await staged()
    const [a, b] = [1, 2].map(() => tab(undefined, { actionLock: createFileLock({ files: folder, dir: '/locks' }) }))
    const release = server.holdCalls()
    const one = answer(a!, true)
    await until(() => server.calls.length === 1)
    expect(await b!.getPendingApproval('s')).toMatchObject({ status: 'busy' })
    expect(await answer(b!, true)).toMatchObject({ approvalRefused: 'in_progress' })
    release()
    await one
    expect(server.calls).toEqual(['one'])
    expect([...files.keys()]).toEqual([])
  })
})

describe('a request that waits before anything is staged', () => {
  const risky = () => ({ classify: (m: string) => (m.includes('delete') ? { riskLevel: 'HIGH' as const, requiresApproval: true } : undefined), responses: ['Done.'], streamChunks: ['Done.'] })
  const gatedIn = async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: `gate-${Math.random()}` })
    const under: ClaimLock = (() => {
      const held = new Set<string>()
      return { claim: async (n) => (held.has(n) ? null : (held.add(n), async () => void held.delete(n))) }
    })()
    // One lock object per tab, over one lock table.
    const tab = () => new PersonalAssistant({ llmClient: createScriptedLLMClient(risky()), memory, actionLock: { claim: under.claim } })
    const first = tab()
    expect(await first.turn('delete everything', { sessionId: 's' })).toMatchObject({ status: 'needs_approval' })
    return { memory, tab, first }
  }

  it('is kept with a note when the chat is reopened, and never run', async () => {
    const { first } = await gatedIn()
    expect(await first.getPendingApproval('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE, userMessage: 'delete everything' })
    expect((await first.getTranscript('s')).map((m) => m.content)).toEqual(['delete everything', DROPPED_APPROVAL_NOTE])
    expect(await first.getPendingApproval('s')).toBeUndefined()
  })

  it('is not called dropped while its card is open in another tab', async () => {
    const { tab, first } = await gatedIn()
    expect(await tab().getPendingApproval('s')).toEqual({ status: 'busy', note: OPEN_ELSEWHERE_NOTE })
    expect(await first.getTranscript('s')).toEqual([])
  })

  it('leaves nothing behind once approved or declined', async () => {
    const approved = await gatedIn()
    await approved.first.turn('delete everything', { sessionId: 's', approved: true })
    expect(await approved.tab().getPendingApproval('s')).toBeUndefined()
    const declined = await gatedIn()
    await declined.first.recordDeclinedRequest('s', 'delete everything', 'risky')
    expect(await declined.tab().getPendingApproval('s')).toBeUndefined()
  })
})

describe('deleting or undoing a conversation ends what it has waiting', () => {
  const ends = {
    delete: (who: PersonalAssistant) => who.deleteConversation('s'),
    clear: (who: PersonalAssistant) => who.clearSession('s'),
    undo: (who: PersonalAssistant) => who.undoLastTurn('s'),
    'try again': (who: PersonalAssistant) => who.replaceLatestExchange('s'),
    'the delete of all data': (who: PersonalAssistant) => who.endWaitingRequests('s'),
  }

  it.each(Object.keys(ends) as (keyof typeof ends)[])('%s in another tab: the open card runs nothing', async (how) => {
    const { server, tab, first, answer, memory, id } = await staged()
    const other = tab()
    await ends[how](other)
    expect(await answer(first, true)).toMatchObject({ status: 'ok', approvalRefused: 'dropped', reply: APPROVAL_REFUSALS.dropped })
    expect(server.calls).toEqual([])
    expect(await memory.get(`file:/tools/.pending-actions/${id}.json`)).toBeUndefined()
    expect(await tab().getPendingApproval('s')).toBeUndefined()
  })

  it('every card of the conversation, an earlier one too', async () => {
    const { server, tab, first, id } = await staged({ script: { responses: [call('one'), call('two')] } })
    const second = (await first.turn('please add note two', { sessionId: 's' })).pendingActionId!
    await tab().deleteConversation('s')
    for (const pendingActionId of [id, second]) expect(await first.turn(MESSAGE, { sessionId: 's', approved: true, pendingActionId })).toMatchObject({ approvalRefused: 'dropped' })
    expect(server.calls).toEqual([])
  })

  it('an action being carried out is not said to be stopped: nothing is changed until it has finished', async () => {
    const { server, tab, first, answer } = await staged()
    const release = server.holdCalls()
    const running = answer(first, true)
    await until(() => server.calls.length === 1)
    const other = tab()
    const before = await other.getTranscript('s')
    expect(await other.deleteConversation('s')).toEqual({ inProgress: true })
    expect(await other.clearSession('s')).toEqual({ inProgress: true })
    expect(await other.undoLastTurn('s')).toEqual({ undone: false, inProgress: true })
    expect(await other.getTranscript('s')).toEqual(before)
    release()
    await running
    expect(await other.deleteConversation('s')).toBeUndefined()
    expect(server.calls).toEqual(['one'])
  })

  it('a request staged by a turn whose conversation is deleted while it runs is not offered', async () => {
    const { server, tab } = await staged()
    const other = tab()
    let ended: Promise<unknown> | undefined
    const busy = tab({ responses: [call('late')] }, { onTrace: (event) => { if (event.kind === 'turn_start') ended ??= other.deleteConversation('s') } })
    const result = await busy.turn('please add note late', { sessionId: 's' })
    await ended
    expect(result).toMatchObject({ status: 'ok', approvalRefused: 'dropped' })
    expect(server.calls).toEqual([])
  })

  const gated = async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: `gone-${Math.random()}` })
    let calls = 0
    const tab = () => {
      const llm = createScriptedLLMClient({ classify: (m) => (m.includes('delete') ? { riskLevel: 'HIGH', requiresApproval: true } : undefined), responses: ['Done.', 'Done.'], streamChunks: ['Done.'] })
      const stream = llm.callChat.bind(llm)
      llm.callChat = (...args) => (calls++, stream(...args))
      return new PersonalAssistant({ llmClient: llm, memory })
    }
    const first = tab()
    await first.turn('hello', { sessionId: 's' })
    expect(await first.turn('delete everything', { sessionId: 's' })).toMatchObject({ status: 'needs_approval' })
    const approve = () => first.turn('delete everything', { sessionId: 's', approved: true })
    return { memory, tab, first, approve, calls: () => calls }
  }

  it.each(['delete', 'clear', 'undo'] as const)('a request with nothing staged, ended by %s elsewhere, does not run', async (how) => {
    const g = await gated()
    await ends[how](g.tab())
    const before = g.calls()
    expect(await g.approve()).toMatchObject({ approvalRefused: 'dropped' })
    expect(g.calls()).toBe(before)
  })

  it('a request with nothing staged does not run once all data is deleted, or twice', async () => {
    const wiped = await gated()
    for (const hit of await wiped.memory.search('', 1000, 0)) await wiped.memory.delete(hit.key as string)
    expect(await wiped.approve()).toMatchObject({ approvalRefused: 'gone' })

    const twice = await gated()
    expect((await twice.approve()).approvalRefused).toBeUndefined()
    expect(await twice.approve()).toMatchObject({ approvalRefused: 'approved' })
  })

  it('a message asked again after that is asked about afresh', async () => {
    const g = await gated()
    await g.tab().deleteConversation('s')
    expect(await g.first.turn('delete everything', { sessionId: 's' })).toMatchObject({ status: 'needs_approval' })
    expect((await g.approve()).approvalRefused).toBeUndefined()
  })
})
