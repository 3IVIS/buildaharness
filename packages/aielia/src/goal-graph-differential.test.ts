import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter, type FsBackend } from '@buildaharness/runtime'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '@buildaharness/runtime'
import { MessageInbox as LiveSteeringChannel } from '@buildaharness/runtime'
import { createSteeringReconcileChannel } from './goal-graph-reconcile.js'
import { getGoalGraphState } from './goal-graph-service.js'
import { resolveTurnGoalThread } from './goal-thread-identity.js'
import { matchGoalIdentity } from './goal-identity-matcher.js'
import { selectActiveThread, forceActivateThread, focusThread, startThread, syncThreadFromTaskGraph } from './goal-thread-scheduler.js'
import {
  addThreadSuggestions, abandonThread, createEmptyGoalGraphRecord, deleteGoalGraphRecord, getActiveThread,
  loadGoalGraphRecord, mintConcurrentReadyThread, readyThreads, saveGoalGraphRecord, tasksForGoal,
} from './goal-graph-store.js'
import { savePlan, type PlanRecord } from './plan-store.js'

// Differential gate for the goal tree: scripted scenarios over the goal-graph code, outputs and stored records recorded in a
// snapshot taken from the code as it was before the generic half moved to the shared part. The snapshot must not change.

class Scripted implements ILLMClient {
  calls: ChatMessage[][] = []
  constructor(private readonly responses: string[]) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(messages: ChatMessage[]): Promise<LLMStructuredResponse> {
    this.calls.push(messages)
    return { content: this.responses[this.calls.length - 1] ?? this.responses.at(-1) ?? '{}' }
  }
}

function fakeBackend(): FsBackend & { files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    async readTextFile(path) { return files.get(path) },
    async writeTextFile(path, contents) { files.set(path, contents) },
    async removeFile(path) { files.delete(path) },
    async mkdir() {},
    async readDir() { return [] },
    async rename(from, to) { const c = files.get(from); if (c === undefined) throw new Error('ENOENT'); files.delete(from); files.set(to, c) },
  }
}

let tick = 0
let uuid = 0
beforeEach(() => {
  tick = 0
  uuid = 0
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
  // the clock moves one second at every read of Date through setSystemTime below
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => `id-${++uuid}` as `${string}-${string}-${string}-${string}-${string}`)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const step = (): void => { vi.setSystemTime(new Date(Date.UTC(2026, 2, 1, 0, 0, ++tick))) }

const plan: PlanRecord = {
  templateName: 'project_planning', successCriteria: 'Ship it.', rationale: 'Because.',
  tasks: [{ id: 't1', description: 'Do it', depends_on: [], status: 'PENDING', riskLevel: 'LOW' }, { id: 't2', description: 'Then this', depends_on: ['t1'], status: 'PENDING' }],
  mode: 'active', executingOnPlan: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('goal tree differential gate', () => {
  it('matches the recorded outputs of the pre-extraction code', async () => {
    const out: Record<string, unknown> = {}
    const backend = fakeBackend()
    const fsp = { backend, workspaceRoot: '/ws' }
    const memory = new InMemoryAdapter()

    // 1. empty record, plan migration, load/save with file mirror
    out.empty = createEmptyGoalGraphRecord()
    await savePlan(memory, 's1', { ...plan }, fsp).catch(() => undefined)
    const migrated = await loadGoalGraphRecord(memory, 's1', fsp)
    out.migrated = migrated
    out.migratedActive = getActiveThread(migrated!)?.id
    out.migratedTasks = tasksForGoal(migrated!, migrated!.threads[0].id).map((t) => t.id)

    // 2. mint concurrent thread, abandon, ready threads
    step()
    let rec = mintConcurrentReadyThread(migrated!, 'Plan a birthday party', migrated!.activeThreadId)
    out.minted = rec
    out.readyAfterMint = readyThreads(rec).map((t) => t.id)
    rec = mintConcurrentReadyThread(rec, 'Orphan goal')
    out.mintedNoPause = rec.threads.at(-1)
    step()
    out.abandoned = abandonThread(rec, 'id-3').threads.map((t) => [t.id, t.status])
    out.abandonedUnknown = abandonThread(rec, 'nope').threads.map((t) => [t.id, t.status])

    // 3. scheduler picks
    out.selectKeeps = selectActiveThread(rec).switched
    const paused = { ...rec, threads: rec.threads.map((t) => ({ ...t, status: t.status === 'ACTIVE' ? ('PAUSED' as const) : t.status })), activeThreadId: null }
    out.selectNone = selectActiveThread(paused)
    const withReady = { ...paused, threads: paused.threads.map((t) => (t.id === 'id-4' ? { ...t, mode: 'active' as const } : t)) }
    step()
    out.selectFifo = selectActiveThread(withReady)
    out.forceIneligible = forceActivateThread(paused, 'id-5')
    out.forceUnknown = forceActivateThread(paused, 'zzz').switched
    step()
    out.forceEligible = forceActivateThread(withReady, 'id-4')
    step()
    out.focusPaused = focusThread(paused, paused.threads[0].id)
    out.focusDrafting = focusThread(paused, 'id-5')
    out.focusDone = focusThread({ ...paused, threads: paused.threads.map((t, i) => (i === 0 ? { ...t, status: 'DONE' as const } : t)) }, paused.threads[0].id).switched
    out.focusUnknown = focusThread(paused, 'zzz').switched
    step()
    out.start = startThread(rec, '  Brand   new\n goal about taxes  ')
    out.startFirst = startThread(createEmptyGoalGraphRecord(), 'x'.repeat(300)).record.threads[0].successCriteria.length

    // 4. sync from task graph
    step()
    const started = startThread(createEmptyGoalGraphRecord(), 'Look things up')
    step()
    const synced1 = syncThreadFromTaskGraph(started.record, started.activeThreadId!, [{ id: 'a', status: 'RUNNING', description: 'A', risk_level: 'LOW' }, { id: 'b', status: 'COMPLETE', depends_on: ['a'] }])
    out.sync1 = synced1
    step()
    out.sync2 = syncThreadFromTaskGraph(synced1, started.activeThreadId!, [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'COMPLETE' }])
    out.syncStale = syncThreadFromTaskGraph(synced1, 'gone', [{ id: 'a', status: 'COMPLETE' }]) === synced1 || 'copied'
    const doneRec = syncThreadFromTaskGraph(synced1, started.activeThreadId!, [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'COMPLETE' }])

    // 5. suggestions
    step()
    const sg = (id: string, description: string, promotion: 'auto' | 'pending_confirm' | 'session_only') => ({ id, description, rationale: 'r', confidence: 'high' as const, promotion, createdAt: 'now' })
    const withSg = addThreadSuggestions(doneRec, started.activeThreadId!, [sg('1', 'Email it', 'auto'), sg('2', ' email IT ', 'pending_confirm'), sg('3', 'Low', 'session_only')])
    out.suggestions = withSg.threads[0].suggestions
    out.suggestionsAllSession = addThreadSuggestions(doneRec, started.activeThreadId!, [sg('3', 'Low', 'session_only')]) === doneRec
    out.suggestionsUnknownThread = addThreadSuggestions(doneRec, 'nope', [sg('1', 'a', 'auto')]).threads.length

    // 6. save, load, delete with files
    await saveGoalGraphRecord(memory, 's2', withSg, fsp)
    out.files = [...backend.files.entries()].filter(([p]) => p.includes('goals')).sort()
    out.loaded = await loadGoalGraphRecord(memory, 's2', fsp)
    out.loadedMissing = await loadGoalGraphRecord(memory, 'other', fsp)
    await deleteGoalGraphRecord(memory, 's2', fsp)
    out.afterDelete = await loadGoalGraphRecord(memory, 's2', fsp)
    const corrupt = fakeBackend()
    corrupt.files.set('/ws/.buildaharness/goals/c.goalgraph.json', '{not json')
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    out.corrupt = await loadGoalGraphRecord(new InMemoryAdapter(), 'c', { backend: corrupt, workspaceRoot: '/ws' })
    err.mockRestore()

    // 7. view
    step()
    await saveGoalGraphRecord(memory, 's3', withSg, fsp)
    await saveGoalGraphRecord(memory, 's4', mintConcurrentReadyThread(withSg, 'drafty', null), fsp)
    out.view = await getGoalGraphState(memory, 's3', fsp)
    out.viewDrafting = await getGoalGraphState(memory, 's4', fsp)
    out.viewEmpty = await getGoalGraphState(memory, 'none', fsp)
    out.viewFromPlanMigration = await getGoalGraphState(new InMemoryAdapter(), 'x')

    // 8. matcher and identity
    const llm1 = new Scripted(['{"matchedGoalId":"c1","ambiguous":false}', '{"matchedGoalId":"c1","ambiguous":true}', '{"matchedGoalId":"ghost","ambiguous":false}', 'garbage'])
    const cands = [{ id: 'c1', description: 'one' }, { id: 'c2', description: 'two' }]
    out.matchOk = await matchGoalIdentity('m', cands, llm1)
    out.matchAmbiguous = await matchGoalIdentity('m', cands, llm1)
    out.matchDangling = await matchGoalIdentity('m', cands, llm1)
    out.matchGarbage = await matchGoalIdentity('m', cands, llm1)
    out.matchNoCandidates = await matchGoalIdentity('m', [], llm1)
    out.matchCalls = llm1.calls.length
    out.matchPrompt = llm1.calls[0]

    const idMem = new InMemoryAdapter()
    step()
    out.identityFirst = await resolveTurnGoalThread({ userMessage: 'first goal', sessionId: 'i', memory: idMem, llmClient: new Scripted([]) })
    step()
    const first = (await loadGoalGraphRecord(idMem, 'i'))!
    out.identityMatched = await resolveTurnGoalThread({ userMessage: 'again', sessionId: 'i', memory: idMem, llmClient: new Scripted([`{"matchedGoalId":"${first.threads[0].id}","ambiguous":false}`]) })
    step()
    out.identityNew = await resolveTurnGoalThread({ userMessage: 'something else', sessionId: 'i', memory: idMem, llmClient: new Scripted(['{"matchedGoalId":null,"ambiguous":false}']) })
    out.identityRecord = await loadGoalGraphRecord(idMem, 'i')
    const broken = new InMemoryAdapter()
    broken.get = async () => { throw new Error('x') }
    out.identityBroken = await resolveTurnGoalThread({ userMessage: 'm', sessionId: 'i', memory: broken, llmClient: new Scripted([]) })

    // 9. steering reconcile for every classification
    const scenarios: [string, string][] = [
      ['SAME_TASK', '{"scopeRelation":"SAME_TASK","urgency":"IMMEDIATE"}'],
      ['SGNT_I', '{"scopeRelation":"SAME_GOAL_NEW_TASK","urgency":"IMMEDIATE"}'],
      ['SGNT_D', '{"scopeRelation":"SAME_GOAL_NEW_TASK","urgency":"DEFERRED"}'],
      ['NG_I', '{"scopeRelation":"NEW_GOAL","urgency":"IMMEDIATE"}'],
      ['NG_D', '{"scopeRelation":"NEW_GOAL","urgency":"DEFERRED"}'],
      ['CANCEL', '{"scopeRelation":"CANCEL_CURRENT","urgency":"IMMEDIATE"}'],
    ]
    for (const [name, response] of scenarios) {
      const mem = new InMemoryAdapter()
      step()
      await saveGoalGraphRecord(mem, 'r', startThread(createEmptyGoalGraphRecord(), 'Current goal').record)
      const ch = new LiveSteeringChannel()
      ch.enqueue('steer ' + name)
      const llm = new Scripted([response])
      const rc = createSteeringReconcileChannel({ steeringChannel: ch, sessionId: 'r', memory: mem, llmClient: llm })
      step()
      const polled = await rc.channel.poll()
      out[`reconcile_${name}`] = { polled, notes: rc.takeNotes(), unconsumed: rc.drainUnconsumed().map((e) => e.message), record: await loadGoalGraphRecord(mem, 'r'), prompt: llm.calls[0] }
    }
    // reconcile with no goal yet, and a second message after a first
    const mem2 = new InMemoryAdapter()
    const ch2 = new LiveSteeringChannel()
    ch2.enqueue('cancel it')
    const rc2 = createSteeringReconcileChannel({ steeringChannel: ch2, sessionId: 'r2', memory: mem2, llmClient: new Scripted(['{"scopeRelation":"CANCEL_CURRENT","urgency":"IMMEDIATE"}']) })
    out.reconcileNoGoal = { polled: await rc2.channel.poll(), record: await loadGoalGraphRecord(mem2, 'r2') }

    expect(JSON.parse(JSON.stringify(out, (_k, v) => (v === undefined ? '__undefined__' : v)))).toMatchSnapshot()
  })
})
