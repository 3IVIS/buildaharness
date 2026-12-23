import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import type { SpendCapConfig, SpendState } from '../spend'
import { RESUME_ATTEMPT_CAP, resumeAttemptsKey } from './harness-turn'
import { SessionStore, type CheckpointLookup } from './session-store'

const checkpoints = (held: Record<string, { stepsUsed: number; order: string[] }>): CheckpointLookup & { deleted: string[] } => ({
  deleted: [],
  async load(runId) {
    const c = held[runId]
    return c ? { progress: { stepsUsed: c.stepsUsed, nodeExecutionOrder: c.order } } : undefined
  },
  async delete(runId) {
    this.deleted.push(runId)
    delete held[runId]
  },
})

const make = (over: Partial<ConstructorParameters<typeof SessionStore>[0]> = {}) => {
  const memory = new InMemoryAdapter()
  return { memory, store: new SessionStore({ memory, ...over }) }
}

describe('session store', () => {
  it('keeps standing rules: record merges, lift drops by position and writes only on a change', async () => {
    const { store, memory } = make()
    expect(await store.recordStandingConstraints('s', ['No tabs', ' no TABS ', 'Short'])).toEqual(['no TABS', 'Short'])
    expect(await store.liftStandingConstraints('s', [9])).toEqual(['no TABS', 'Short'])
    expect(await store.liftStandingConstraints('s', [1])).toEqual(['Short'])
    expect(await memory.get('standing-constraints:s')).toEqual(['Short'])
    expect(await store.applyStandingConstraints('s', { stated: ['A', 'B'], lasting: [2], lifted: [1] })).toEqual(['B'])
    expect(await store.applyStandingConstraints('s', {})).toBeNull()
  })

  it('shows a notice once, survives a restart through the store, and holds the generic one back after any other', async () => {
    const { store, memory } = make()
    expect(await store.firstUnseenNotice('s', [undefined, '', 'conflict A'], 'generic')).toBe('conflict A')
    expect(await store.firstUnseenNotice('s', ['conflict A', 'generic'], 'generic')).toBeUndefined()
    const restarted = new SessionStore({ memory })
    expect(await restarted.firstUnseenNotice('s', ['conflict A'])).toBeUndefined()
    expect(await restarted.firstUnseenNotice('s', ['conflict B'])).toBe('conflict B')
    const fresh = make().store
    expect(await fresh.firstUnseenNotice('t', ['generic'], 'generic')).toBe('generic')
  })

  it('records spend even with no ceiling and checks only against a configured one', async () => {
    const config: SpendCapConfig = { sessionCallLimit: 1 }
    const check = (state: SpendState, c: SpendCapConfig) => ({ allowed: state.cumulativeCalls < (c.sessionCallLimit ?? 99), reason: 'cap' })
    const open = make({ spend: { config: undefined, check } }).store
    await open.recordSpend('s', { inputTokens: 1, outputTokens: 1 })
    expect((await open.getSpendState('s')).cumulativeCalls).toBe(1)
    expect(await open.checkSpendForTurn('s')).toEqual({ allowed: true })
    const capped = make({ spend: { config, check } }).store
    expect(await capped.checkSpendForTurn('s')).toMatchObject({ allowed: true })
    await Promise.all([capped.recordSpend('s', undefined), capped.recordSpend('s', undefined)])
    expect((await capped.getSpendState('s')).cumulativeCalls).toBe(2)
    expect(await capped.checkSpendForTurn('s')).toMatchObject({ allowed: false })
  })

  it('plan mode is per session or per thread and exit clears it', async () => {
    const { store } = make()
    expect(await store.getPlanModeState('s')).toBeNull()
    const a = await store.enterPlanMode('s')
    const b = await store.enterPlanMode('s', 't1')
    expect(a.active && b.active && a.draftId !== b.draftId).toBe(true)
    await store.exitPlanMode('s')
    expect(await store.getPlanModeState('s')).toBeNull()
    expect((await store.getPlanModeState('s', 't1'))?.draftId).toBe(b.draftId)
  })

  it('appends with an index entry, holds steering until the reply, skips what the app says to skip and shapes the reply', async () => {
    const { store, memory } = make({ skipUserMessage: (c) => c.startsWith('[nudge]'), assistantText: (c, rec) => c + rec.map((r) => `\n+${r}`).join('') })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: 'question' })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: '[nudge] retry' })
    store.recordAbsorbedSteering('s', 'also this')
    await store.appendMessage('s', 'transcript:s', { role: 'assistant', content: 'answer', actionRecord: ['wrote a'] })
    expect(await store.getTranscript('s')).toEqual([
      { role: 'user', content: 'question' },
      { role: 'user', content: 'also this' },
      { role: 'assistant', content: 'answer\n+wrote a' },
    ])
    expect(await memory.get('transcript-msg-count:s')).toBe(3)
    expect((await store.searchTranscript('question'))[0]?.content).toBe('question')
  })

  it('an index that cannot be written is reported and never loses the message', async () => {
    const memory = new InMemoryAdapter()
    const real = memory.set.bind(memory)
    memory.set = async (key, value, mode) => {
      if (key.startsWith('transcript-msg')) throw new Error('disk')
      return real(key, value, mode)
    }
    const errors: string[] = []
    const store = new SessionStore({ memory, onError: (where) => errors.push(where) })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: 'hi' })
    expect(await store.getTranscript('s')).toHaveLength(1)
    expect(errors).toEqual(['index'])
  })

  it('records a declined request as a settled pair and undo removes the last exchange, including steering notes', async () => {
    const { store } = make()
    await store.recordDeclined('s', 'delete it', 'It is risky.')
    expect((await store.getTranscript('s')).map((m) => m.content)).toEqual(['delete it', '(Declined — It is risky. No action was taken.)'])
    expect(await store.undoLastTurn('s')).toEqual({ undone: true })
    expect(await store.getTranscript('s')).toEqual([])
    expect(await store.undoLastTurn('s')).toEqual({ undone: false })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: 'a' })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: 'b' })
    await store.undoLastTurn('s')
    expect(await store.getTranscript('s')).toEqual([])
  })

  it('folds a transcript for a turn only when the app gave a fold, tells flush what goes, and never lets a flush failure block it', async () => {
    const unfolded = make().store
    await unfolded.appendMessage('s', 'transcript:s', { role: 'user', content: 'a' })
    expect(await unfolded.loadAndFoldTranscript('s')).toHaveLength(1)

    const { store, memory } = make({
      aboutToFold: (t) => (t.length > 1 ? t.slice(0, 1) : undefined),
      fold: async (t) => (t.length > 1 ? { transcript: [{ role: 'user', content: 'summary' }], compacted: true } : { transcript: t, compacted: false }),
    })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: 'a' })
    await store.appendMessage('s', 'transcript:s', { role: 'assistant', content: 'b' })
    const flushed: unknown[] = []
    const out = await store.loadAndFoldTranscript('s', undefined, async (older) => { flushed.push(older); throw new Error('flush failed') })
    expect(out).toEqual([{ role: 'user', content: 'summary' }])
    expect(flushed).toHaveLength(1)
    expect(await memory.get('transcript:s')).toEqual(out)
  })

  it('swallows a failing reply hook', () => {
    const { store } = make()
    store.replyReadyHook = () => { throw new Error('log') }
    expect(() => store.replyReady('s', 'x')).not.toThrow()
  })

  it('reports, clears and weighs checkpoints, and ends a conversation in two halves', async () => {
    const held = { 'turn:s': { stepsUsed: 3, order: ['a', 'b'] } }
    const cp = checkpoints(held)
    const { store, memory } = make({ checkpoints: cp })
    await memory.set(resumeAttemptsKey('s'), 1)
    expect(await store.getCheckpointStatus('s')).toEqual({ present: true, stepsUsed: 3, currentNode: 'b', failedResumeAttempts: 1 })
    expect(await store.getCheckpointStatus('other')).toMatchObject({ present: false, failedResumeAttempts: 0 })
    await store.appendMessage('s', 'transcript:s', { role: 'user', content: 'a' })
    expect(await store.anySessionResumable()).toBe(true)
    await memory.set(resumeAttemptsKey('s'), RESUME_ATTEMPT_CAP)
    expect(await store.anySessionResumable()).toBe(false)
    expect(await store.clearCheckpoint('s')).toEqual({ cleared: true, stepsUsed: 3, currentNode: 'b' })
    expect(await store.clearCheckpoint('s')).toEqual({ cleared: false })
    expect(await memory.get(resumeAttemptsKey('s'))).toBeUndefined()

    await store.recordStandingConstraints('s', ['x'])
    await store.enterPlanMode('s')
    await store.firstUnseenNotice('s', ['n'])
    store.recordAbsorbedSteering('s', 'held')
    await store.clearTranscript('s')
    expect(await store.getTranscript('s')).toEqual([])
    await store.clearBookkeeping('s')
    expect(await store.getStandingConstraints('s')).toEqual([])
    expect(await store.getPlanModeState('s')).toBeNull()
    expect(await memory.get('notified-contradictions:s')).toBeUndefined()
    expect(cp.deleted).toContain('turn:s')
    await store.appendMessage('s', 'transcript:s', { role: 'assistant', content: 'r' })
    expect((await store.getTranscript('s')).map((m) => m.content)).toEqual(['r'])
  })

  it('a cleared conversation is no longer found by search; another one still is', async () => {
    const { store } = make()
    await store.appendMessage('a', 'transcript:a', { role: 'user', content: 'dentist on Friday' })
    await store.appendMessage('b', 'transcript:b', { role: 'user', content: 'dentist on Monday' })
    await store.clearTranscript('a')
    expect((await store.searchTranscript('dentist')).map((h) => h.sessionId)).toEqual(['b'])
  })

  it('backfills the index of a conversation kept before it existed, once', async () => {
    const { store, memory } = make()
    await memory.set('transcript:old', { role: 'user', content: 'dentist on Friday' }, 'append')
    await store.backfillMessageIndex()
    expect((await store.searchTranscript('dentist')).map((h) => h.sessionId)).toEqual(['old'])
    expect(await memory.get('message-index-backfill-version')).toBe(1)
  })
})
