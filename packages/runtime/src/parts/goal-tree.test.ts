import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import {
  abandonThread, addThreadSuggestions, chooseGoalForMessage, createGoalTreeStore, focusThread, forceActivateThread, getActiveThread, goalGraphView, matchGoalIdentity,
  mintConcurrentReadyThread, readyThreads, reconcileSteering, selectActiveThread, startThread, syncThreadFromTaskGraph,
  type GoalGraphBase, type GoalThreadBase, type NewGoalThread,
} from './goal-tree'

// An app record that is not the one the assistant uses: it has its own extra field, to show the part only needs the base.
interface Thread extends GoalThreadBase { owner: string }
type Rec = GoalGraphBase<Thread>

const make: NewGoalThread<Rec> = (i) => ({ id: i.id, status: i.status, mode: i.mode, relationToSiblings: i.relationToSiblings, siblingIds: i.siblingIds, successCriteria: i.description, tasks: [], owner: 'me', createdAt: i.now, updatedAt: i.now })
const empty = (): Rec => ({ threads: [], activeThreadId: null, createdAt: 't', updatedAt: 't' })
const activeCount = (r: Rec): number => r.threads.filter((t) => t.status === 'ACTIVE').length

class Llm implements ILLMClient {
  calls = 0
  constructor(private readonly answer: string) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(_m: ChatMessage[]): Promise<LLMStructuredResponse> { this.calls++; return { content: this.answer } }
}

describe('goal tree part', () => {
  it('keeps at most one ACTIVE thread and never writes the pointer on a mint', () => {
    let r = startThread(empty(), 'a', make).record
    r = mintConcurrentReadyThread(r, 'b', r.activeThreadId, make)
    expect(activeCount(r)).toBe(0)
    expect(r.threads[0].status).toBe('PAUSED')
    expect(r.threads[0].siblingIds).toEqual([r.threads[1].id])
    expect(readyThreads(r)).toEqual([]) // drafting is not selectable
  })

  it('property: any sequence of start / focus / select / force / abandon leaves at most one ACTIVE thread and the pointer on it', () => {
    let seed = 7
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    let r = empty()
    for (let i = 0; i < 300; i++) {
      const ids = r.threads.map((t) => t.id)
      const pick = ids.length ? ids[rnd(ids.length)] : 'none'
      switch (rnd(6)) {
        case 0: r = startThread(r, `goal ${i}`, make).record; break
        case 1: r = focusThread(r, pick).record; break
        case 2: r = selectActiveThread(r).record; break
        case 3: r = forceActivateThread(r, pick).record; break
        case 4: r = abandonThread(r, pick); break
        default: r = mintConcurrentReadyThread(r, `new ${i}`, getActiveThread(r)?.id, make)
      }
      expect(activeCount(r)).toBeLessThanOrEqual(1)
      const active = getActiveThread(r)
      if (active) expect(r.activeThreadId).toBe(active.id)
    }
  })

  it('selects FIFO among eligible threads and keeps a thread that has focus', () => {
    let r = startThread(empty(), 'a', make).record
    r = { ...r, threads: [...r.threads, { ...make({ id: 'x', status: 'READY', mode: 'active', description: 'x', relationToSiblings: undefined, siblingIds: undefined, now: '2026-01-02' }) }, { ...make({ id: 'y', status: 'READY', mode: 'active', description: 'y', relationToSiblings: undefined, siblingIds: undefined, now: '2026-01-01' }) }] }
    expect(selectActiveThread(r).switched).toBe(false)
    const none = { ...r, threads: r.threads.map((t) => (t.status === 'ACTIVE' ? { ...t, status: 'PAUSED' as const } : t)), activeThreadId: null }
    expect(selectActiveThread(none).activeThreadId).toBe('y')
  })

  it('does not reopen DONE or unblock BLOCKED threads on focus', () => {
    const r: Rec = { ...empty(), threads: [make({ id: 'd', status: 'READY', mode: 'active', description: 'd', relationToSiblings: undefined, siblingIds: undefined, now: 't' })] }
    r.threads[0].status = 'DONE'
    expect(focusThread(r, 'd').switched).toBe(false)
    r.threads[0].status = 'BLOCKED'
    expect(focusThread(r, 'd').switched).toBe(false)
  })

  it('marks a thread DONE when every counted task is COMPLETE, ignoring cancelled ones, and never when empty', () => {
    let r = startThread(empty(), 'a', make).record
    const id = r.activeThreadId as string
    r = syncThreadFromTaskGraph(r, id, [])
    expect(r.threads[0].status).toBe('ACTIVE')
    r = syncThreadFromTaskGraph(r, id, [{ id: 't1', status: 'RUNNING' }, { id: 't2', status: 'COMPLETE' }])
    expect(r.threads[0].tasks.map((t) => t.status)).toEqual(['PENDING', 'COMPLETE'])
    r = syncThreadFromTaskGraph(r, id, [{ id: 't1', status: 'COMPLETE' }])
    expect(r.threads[0].status).toBe('DONE')
    // the record's own stamp moves with the clock (millisecond ISO time): only the threads must stay as they were
    expect(syncThreadFromTaskGraph(r, 'gone', []).threads).toEqual(r.threads)
  })

  it('de-duplicates suggestions and drops session-only ones', () => {
    const r = startThread(empty(), 'a', make).record
    const sg = (d: string, promotion: 'auto' | 'session_only') => ({ id: d, description: d, rationale: '', confidence: 'high' as const, promotion, createdAt: 't' })
    const out = addThreadSuggestions(r, r.threads[0].id, [sg('Do X', 'auto'), sg(' do x ', 'auto'), sg('Low', 'session_only')])
    expect(out.threads[0].suggestions?.map((s) => s.description)).toEqual(['Do X'])
    expect(addThreadSuggestions(r, r.threads[0].id, [sg('Low', 'session_only')])).toBe(r)
  })

  it('views a record, and the empty view for none', () => {
    const r = startThread(empty(), 'a', make).record
    expect(goalGraphView(r).threads[0]).toMatchObject({ isActive: true, visibility: 'freshly_computed', tasks: { total: 0 } })
    expect(goalGraphView(null)).toEqual({ activeThreadId: null, threads: [] })
  })

  it('reconciles steering: note, later, new goal (focus only when urgent and eligible), cancel', () => {
    const r = startThread(empty(), 'current', make).record
    expect(reconcileSteering(r, 'm', 'SAME_TASK', 'DEFERRED', make)).toEqual({ to: 'note' })
    expect(reconcileSteering(r, 'm', 'SAME_GOAL_NEW_TASK', 'DEFERRED', make)).toEqual({ to: 'later' })
    expect(reconcileSteering(r, 'm', 'SAME_GOAL_NEW_TASK', 'IMMEDIATE', make)).toEqual({ to: 'note' })
    const ng = reconcileSteering(r, 'other', 'NEW_GOAL', 'IMMEDIATE', make)
    expect(ng.to).toBe('later')
    expect(ng.record?.threads).toHaveLength(2)
    expect(ng.record?.threads[0].status).toBe('PAUSED')
    const cancel = reconcileSteering(r, 'stop', 'CANCEL_CURRENT', 'IMMEDIATE', make)
    expect(cancel).toMatchObject({ to: 'later', cancelCurrent: true })
    expect(cancel.record?.threads[0].status).toBe('ABANDONED')
    expect(reconcileSteering(empty(), 'stop', 'CANCEL_CURRENT', 'IMMEDIATE', make)).toEqual({ to: 'later', cancelCurrent: true })
  })

  it('stores in memory and files, file wins, corrupt file ignored, legacy migrated once', async () => {
    const memory = new InMemoryAdapter()
    const rec = startThread(empty(), 'a', make).record
    const files = new Map<string, unknown>()
    const store = createGoalTreeStore<Rec>({
      memory, memoryKey: (s) => `g:${s}`, parse: (v) => v as Rec,
      files: { pathOf: (k) => k, get: async (k) => (files.has(k) ? { status: 'ok' as const, value: files.get(k) as Rec } : { status: 'missing' as const }), put: async (k, v) => { files.set(k, v) }, remove: async (k) => { files.delete(k) }, list: async () => [] },
    })
    await store.save('s', rec)
    expect(files.get('s')).toEqual(rec)
    expect(await store.load('s')).toEqual(rec)
    await store.remove('s')
    expect(await store.load('s')).toBeNull()
    let migrations = 0
    const m2 = createGoalTreeStore<Rec>({ memory, memoryKey: (s) => `m:${s}`, parse: (v) => v as Rec, migrateLegacy: async () => { migrations++; return rec } })
    expect(await m2.load('x')).toEqual(rec)
    expect(await m2.load('x')).toEqual(rec)
    expect(migrations).toBe(1)
  })

  it('matches goals: ok, ambiguous, unknown id, no candidates without a call', async () => {
    const c = [{ id: 'a', description: 'one' }]
    expect(await matchGoalIdentity('m', c, new Llm('{"matchedGoalId":"a","ambiguous":false}'))).toEqual({ matchedGoalId: 'a', ambiguous: false })
    expect(await matchGoalIdentity('m', c, new Llm('{"matchedGoalId":"a","ambiguous":true}'))).toEqual({ matchedGoalId: null, ambiguous: true })
    expect((await matchGoalIdentity('m', c, new Llm('{"matchedGoalId":"zz","ambiguous":false}'))).matchedGoalId).toBeNull()
    const none = new Llm('{}')
    await matchGoalIdentity('m', [], none)
    expect(none.calls).toBe(0)
  })

  it('chooses the goal for a message: match focuses, no match starts, no candidates makes no call', async () => {
    const r = startThread(empty(), 'a', make).record
    const id = r.activeThreadId as string
    const same = await chooseGoalForMessage(r, 'm', async () => ({ matchedGoalId: id, ambiguous: false }), make)
    expect(same).toEqual({ threadId: id, record: null }) // already focused: nothing to save
    const fresh = await chooseGoalForMessage(r, 'm', async () => ({ matchedGoalId: null, ambiguous: false }), make)
    expect(fresh.record?.threads).toHaveLength(2)
    let asked = 0
    await chooseGoalForMessage(empty(), 'm', async () => { asked++; return { matchedGoalId: null, ambiguous: false } }, make)
    expect(asked).toBe(0)
  })
})
