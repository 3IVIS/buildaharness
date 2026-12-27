// The states a reopened conversation can find a waiting request in that the whole-assistant tests (pending-approval.test.ts) do not reach:
// the answer failed, another window is carrying it out, a batch question, and a message that waits with nothing staged.
import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, type ClaimState } from '@buildaharness/runtime'
import {
  PendingApprovals, BUSY_APPROVAL_NOTE, DROPPED_APPROVAL_NOTE, FAILED_BEFORE_WARNING, INTERRUPTED_APPROVAL_NOTE, OPEN_ELSEWHERE_NOTE,
  type PendingApprovalPorts,
} from './pending-approval.js'
import type { PendingActionRecord } from './file-tools.js'

function harness() {
  const memory = new InMemoryAdapter({ scope: 'thread', namespace: `states-${Math.random()}` })
  const transcript = [{ content: 'write a.md' }]
  const records = new Map<string, PendingActionRecord>([['a1', { kind: 'write', path: 'a.md', content: 'x' } as PendingActionRecord]])
  const states = new Map<string, ClaimState>()
  const busy = new Set<string>()
  const held = new Set<string>()
  const discarded: string[] = []
  const kept: string[][] = []
  let now = 1_000
  const ports: PendingApprovalPorts = {
    memory,
    transcript: async () => transcript,
    record: async (id) => records.get(id),
    discard: async (id) => { discarded.push(id); records.delete(id) },
    discardLoop: async () => undefined,
    reason: async () => 'Proposes writing to "a.md"',
    claims: {
      inspect: async (id: string, fn: (s: ClaimState | undefined) => Promise<unknown>) => (busy.has(id) ? 'busy' : fn(states.get(id))),
      drop: async (id: string) => void states.set(id, { status: 'dropped' } as ClaimState),
      seen: async () => undefined,
    } as unknown as PendingApprovalPorts['claims'],
    lock: {
      claim: async (name: string) => {
        if (held.has(name)) return null
        held.add(name)
        return async () => void held.delete(name)
      },
    },
    keep: async (_s, userMessage, note) => void kept.push([userMessage, note]),
    now: () => now,
  }
  const approvals = new PendingApprovals(ports)
  const stage = (kind: 'write' | 'batch' = 'write') => approvals.waiting('s', { pendingActionId: 'a1', kind, reason: 'Run these 3 searches?', userMessage: 'write a.md' })
  return { approvals, memory, transcript, records, states, busy, held, discarded, kept, stage, tick: (ms: number) => { now += ms } }
}

describe('a request whose answer failed', () => {
  it('is offered again with a warning that it may have happened, while its record is still there', async () => {
    const h = harness()
    await h.stage()
    await h.approvals.answering('s', 'a1', true)
    await h.approvals.failed('s', 'a1')
    h.states.set('a1', { status: 'failed' } as ClaimState)
    const view = await h.approvals.view('s')
    expect(view).toMatchObject({ status: 'pending', pendingActionId: 'a1' })
    expect(view?.status === 'pending' && view.reason).toBe(`${FAILED_BEFORE_WARNING}\nProposes writing to "a.md"`)
  })

  it('is not offered again once the record it would run is gone', async () => {
    const h = harness()
    await h.stage()
    await h.approvals.answering('s', 'a1', true)
    h.records.delete('a1')
    await h.approvals.failed('s', 'a1')
    expect(await h.approvals.view('s')).toEqual({ status: 'dropped', note: INTERRUPTED_APPROVAL_NOTE })
  })

  it('leaves the mark of a different request alone', async () => {
    const h = harness()
    await h.stage()
    await h.approvals.answering('s', 'a1', true)
    await h.approvals.failed('s', 'other')
    await h.approvals.answered('s', 'other')
    expect(await h.approvals.view('s')).toEqual({ status: 'dropped', note: INTERRUPTED_APPROVAL_NOTE })
  })
})

describe('a request another window holds', () => {
  it('is reported busy, and nothing is dropped', async () => {
    const h = harness()
    await h.stage()
    h.busy.add('a1')
    expect(await h.approvals.view('s')).toEqual({ status: 'busy', note: BUSY_APPROVAL_NOTE })
    expect(h.discarded).toEqual([])
  })

  it('was claimed and never finished: reported as interrupted, never offered', async () => {
    const h = harness()
    await h.stage()
    h.states.set('a1', { status: 'claimed' } as ClaimState)
    expect(await h.approvals.view('s')).toEqual({ status: 'dropped', note: INTERRUPTED_APPROVAL_NOTE })
    expect(h.discarded).toEqual(['a1'])
  })

  it('was finished there: nothing to show', async () => {
    const h = harness()
    await h.stage()
    h.states.set('a1', { status: 'done' } as ClaimState)
    expect(await h.approvals.view('s')).toBeUndefined()
    expect(await h.approvals.view('s')).toBeUndefined()
  })
})

describe('a batch question (no staged record)', () => {
  it('is shown as it was asked while the batch is stored', async () => {
    const h = harness()
    h.records.delete('a1')
    await h.memory.set('batch-pending:a1', { items: 3 })
    await h.stage('batch')
    expect(await h.approvals.view('s')).toMatchObject({ status: 'pending', pendingActionKind: 'batch', reason: 'Run these 3 searches?' })
  })

  it('is dropped once the batch is gone', async () => {
    const h = harness()
    await h.stage('batch')
    expect(await h.approvals.view('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE })
  })

  it('is dropped, and the stored batch with it, after a day', async () => {
    const h = harness()
    await h.memory.set('batch-pending:a1', { items: 3 })
    await h.stage('batch')
    h.tick(25 * 3600_000)
    expect(await h.approvals.view('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE })
    expect(await h.memory.get('batch-pending:a1')).toBeFalsy()
  })
})

describe('a message that waits with nothing staged', () => {
  it('is kept in the conversation and dropped when the chat is reopened where it was asked', async () => {
    const h = harness()
    expect(await h.approvals.gated('s', 'delete everything')).toBe(true)
    expect(await h.approvals.waitingMessage('s')).toBe('delete everything')
    expect(await h.approvals.view('s')).toEqual({ status: 'dropped', note: DROPPED_APPROVAL_NOTE, userMessage: 'delete everything' })
    expect(h.kept).toEqual([['delete everything', DROPPED_APPROVAL_NOTE]])
    expect(await h.approvals.waitingMessage('s')).toBeUndefined()
  })

  it('is left alone while its card is open in another tab', async () => {
    const h = harness()
    await h.approvals.gated('s', 'delete everything')
    // A second tab has its own lock object, so it cannot release the first tab's card: the name is simply held.
    const other = new PendingApprovals({
      memory: h.memory, lock: { claim: async () => null },
    } as unknown as PendingApprovalPorts)
    expect(await other.view('s')).toEqual({ status: 'busy', note: OPEN_ELSEWHERE_NOTE })
    expect(h.kept).toEqual([])
  })

  it('cannot be approved by a card left open after it was declined', async () => {
    const h = harness()
    await h.approvals.gated('s', 'delete everything')
    const gate = await h.approvals.gateOf('s', 'delete everything')
    expect(gate).toBeDefined()
    await h.approvals.declinedMessage('s', 'delete everything')
    expect(h.states.get(gate!)).toEqual({ status: 'dropped' })
    expect(await h.approvals.waitingMessage('s')).toBeUndefined()
  })

  it('is not staged by a turn whose conversation was ended while it ran', async () => {
    const h = harness()
    expect(await h.approvals.gated('s', 'delete everything', 7)).toBe(false)
    // It was asked about, so a yes to it is claimed under a gate that does not stand: refused, not run.
    const gate = await h.approvals.gateOf('s', 'delete everything')
    expect(gate).toBeDefined()
    expect(await h.approvals.gateStands('s', 'delete everything', gate!)).toBe(false)
  })
})
