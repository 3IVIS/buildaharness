import { describe, expect, it } from 'vitest'
import { completeGoalThread, escalationReason, pacingReply, recordExchange, savePlanProgress, syncGoalThreadEvidence, syncGoalThreadSafely, type ExchangePorts, type GoalSyncPorts } from './turn-results'

describe('recordExchange', () => {
  it('writes both messages, signals the reply, checks the facts, then builds the notice from what it found', async () => {
    const log: string[] = []
    const ports: ExchangePorts<string, string, string> = {
      appendMessage: async (s, k, role, c) => { log.push(`${role}:${s}:${k}:${c}`) },
      replyReady: (s, r) => log.push(`ready ${s} ${r}`),
      recordFacts: async (_s, m, cl) => { log.push(`facts ${m} ${cl}`); return { contradictions: ['x'] } },
      contradictionNotice: async (_s, layers, cs) => { log.push(`notice ${layers.join(',')} ${cs.join(',')}`); return 'n' },
    }
    const notice = await recordExchange(ports, { sessionId: 's', transcriptKey: 'k', userMessage: 'u', reply: 'r', classification: 'c', layerActivity: ['L'] })
    expect(notice).toBe('n')
    expect(log).toEqual(['user:s:k:u', 'assistant:s:k:r', 'ready s r', 'facts u c', 'notice L x'])
  })
})

describe('plan progress and replies', () => {
  it('saves then traces what was saved', async () => {
    const log: string[] = []
    const saved = await savePlanProgress({ save: async (_s, p: string, t: string) => ({ plan: `${p}+${t}`, planStatus: { completionPct: 50 } }), planUpdated: (p, st) => log.push(`${p} ${st.completionPct}`) }, 's', 'plan', 'tasks', undefined)
    expect(saved.plan).toBe('plan+tasks')
    expect(log).toEqual(['plan+tasks 50'])
  })
  it('the pacing reply keeps what was shown and adds the question; empty replies are just the note', () => {
    expect(pacingReply('done A', { description: 'B' })).toEqual({ reply: 'done A\n\nReady to continue with: B? (reply to proceed)', pausedNote: 'Ready to continue with: B? (reply to proceed)' })
    expect(pacingReply('  ', undefined).reply).toBe('All plan steps have run — let me know if you want anything else.')
  })
  it('the escalation reason prefers the question with its choices, then the missing information, then the reason', () => {
    expect(escalationReason({ question: 'Q?', options: ['a', 'b'], missing_info: ['m'], reason: 'r' })).toBe('Q? (a / b)')
    expect(escalationReason({ question: 'Q?', options: [], missing_info: ['m'], reason: 'r' })).toBe('Q?')
    expect(escalationReason({ missing_info: ['m1', 'm2'], reason: 'r' })).toBe('m1; m2')
    expect(escalationReason({ missing_info: [], reason: 'r' })).toBe('r')
  })
})

interface Thread { id: string; status: string; tasks: { id: string; status: string }[] }
type Rec = { threads: Thread[]; suggestions: string[] }
function goal(over: { propose?: boolean; failProposal?: boolean; enabled?: boolean; saved?: Rec[]; failed?: string[] } = {}) {
  const saved = over.saved ?? []
  let stored: Rec | null = { threads: [{ id: 't', status: 'ACTIVE', tasks: [{ id: 'a', status: 'PENDING' }] }], suggestions: [] }
  const ports: GoalSyncPorts<Rec, Thread, { id: string; status: string }, string> = {
    enabled: over.enabled ?? true,
    load: async () => stored,
    empty: () => ({ threads: [], suggestions: [] }),
    save: async (_s, r) => { saved.push(r); stored = r },
    sync: (r, id, tasks) => ({ ...r, threads: r.threads.map((t) => (t.id === id ? { ...t, tasks, status: tasks.every((x) => x.status === 'COMPLETE') ? 'DONE' : t.status } : t)) }),
    thread: (r, id) => r.threads.find((t) => t.id === id),
    statusOf: (t) => t.status,
    proposeNextSteps: over.propose ? async () => { if (over.failProposal) throw new Error('x'); return ['next'] } : undefined,
    addSuggestions: (r, _id, sug) => ({ ...r, suggestions: sug }),
    threadTasks: (r, id) => r.threads.find((t) => t.id === id)?.tasks,
    failed: (what) => over.failed?.push(what),
  }
  return { ports, saved }
}

describe('goal thread sync', () => {
  it('does nothing without a thread or a store', async () => {
    const a = goal({ enabled: false }); await syncGoalThreadEvidence(a.ports, 's', 't', [])
    const b = goal(); await syncGoalThreadEvidence(b.ports, 's', undefined, [])
    expect(a.saved).toHaveLength(0)
    expect(b.saved).toHaveLength(0)
  })
  it('proposes next steps once, when the sync carries the thread to done; a failed proposal only means none', async () => {
    const a = goal({ propose: true }); await syncGoalThreadEvidence(a.ports, 's', 't', [{ id: 'a', status: 'COMPLETE' }])
    expect(a.saved[0].suggestions).toEqual(['next'])
    await syncGoalThreadEvidence(a.ports, 's', 't', [{ id: 'a', status: 'COMPLETE' }])
    expect(a.saved[1].suggestions).toEqual(['next'])
    const b = goal({ propose: true, failProposal: true }); await syncGoalThreadEvidence(b.ports, 's', 't', [{ id: 'a', status: 'COMPLETE' }])
    expect(b.saved[0].suggestions).toEqual([])
    expect(b.saved[0].threads[0].status).toBe('DONE')
  })
  it('completing marks the thread tasks complete; the safe entries report a failure instead of throwing', async () => {
    const a = goal(); await completeGoalThread(a.ports, 's', 't')
    expect(a.saved[0].threads[0].status).toBe('DONE')
    const failed: string[] = []
    const b = goal({ failed }); b.ports.save = async () => { throw new Error('disk') }
    await syncGoalThreadSafely(b.ports, 's', 't', [])
    await completeGoalThread(b.ports, 's', 't')
    expect(failed).toEqual(['sync', 'complete'])
  })
})
