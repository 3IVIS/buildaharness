// A library's overdue notices: look up the loan, ask whether it is overdue, then post the notice.
import { describe, it, expect } from 'vitest'
import { advanceStepRun, type StepRunPlan, type StepRunPorts } from './step-run'
import { grantAllowance, allAllowed, carryAllowance } from './unattended-allowance'
import { NotAppliedError } from './approval'
import { InMemoryAdapter } from '../memory/in-memory'
import type { MemoryAdapter } from '../memory/adapter'

const plan = (over: Partial<StepRunPlan> = {}): StepRunPlan => ({
  id: 'overdue',
  revision: 1,
  steps: [
    { id: 'loan', node: 'lookup' },
    { id: 'late', node: 'is_late', inputs: [{ name: 'loan', from: 'loan' }] },
    { id: 'post', node: 'post', onlyIf: 'late', inputs: [{ name: 'loan', from: 'loan' }], targets: ['reader@example.org'] },
  ],
  ...over,
})

function world({ late = true } = {}) {
  const inner = new InMemoryAdapter()
  const disk = { writes: 0, dieAfter: Infinity }
  const store: MemoryAdapter = {
    get: async (key) => {
      const text = (await inner.get(key)) as string | undefined
      return text === undefined ? undefined : JSON.parse(text)
    },
    set: async (key, value) => {
      if (++disk.writes > disk.dieAfter) throw new Error('the process died')
      await inner.set(key, JSON.stringify(value))
    },
    search: async () => [],
    delete: (key) => inner.delete(key),
  }
  const ran: string[] = []
  const fail: Record<string, Error> = {}
  const ports: StepRunPorts = {
    store,
    nodes: {
      check: () => [],
      describe: (id: string) => ({ fingerprint: id, rerunSafe: id !== 'post' }) as never,
      run: async ({ nodeId }: { nodeId: string }) => {
        ran.push(nodeId)
        if (fail[nodeId]) throw fail[nodeId]
        return nodeId === 'is_late' ? { yes: late } : { text: `${nodeId} done` }
      },
    },
  }
  return { ports, disk, ran, fail, posted: () => ran.filter((n) => n === 'post').length }
}

describe('a step run', () => {
  it('waits before acting, and acts once after the matching yes', async () => {
    const { ports, posted } = world()
    const first = await advanceStepRun(plan(), 'r', ports)
    expect(first.state).toBe('waiting_for_approval')
    expect(first.waiting).toMatchObject({ stepId: 'post', targets: ['reader@example.org'], content: { loan: { text: 'lookup done' } } })
    expect(first.steps.map((s) => s.state)).toEqual(['done', 'done', 'waiting_for_approval'])
    const wrong = await advanceStepRun(plan(), 'r', ports, { approve: { stepId: 'post', fingerprint: 'x' } })
    expect(wrong).toMatchObject({ state: 'waiting_for_approval', reason: 'that is not what is waiting' })
    expect(posted()).toBe(0)
    const approve = { stepId: 'post', fingerprint: first.waiting!.fingerprint }
    expect((await advanceStepRun(plan(), 'r', ports, { approve })).state).toBe('done')
    await advanceStepRun(plan(), 'r', ports, { approve })
    expect(posted()).toBe(1)
  })

  it('refuses a yes after the plan was edited', async () => {
    const { ports, posted } = world()
    const first = await advanceStepRun(plan(), 'r', ports)
    const approve = { stepId: 'post', fingerprint: first.waiting!.fingerprint }
    for (const edited of [plan({ revision: 2 }), plan({ steps: plan().steps.map((s) => (s.targets ? { ...s, targets: ['other@example.org'] } : s)) })]) {
      expect((await advanceStepRun(edited, 'r', ports, { approve })).state).not.toBe('done')
    }
    expect(posted()).toBe(0)
  })

  it('skips a guarded step, and expires an unanswered approval', async () => {
    const early = world({ late: false })
    const done = await advanceStepRun(plan(), 'r', early.ports)
    expect([done.state, done.steps[2]!.state, early.posted()]).toEqual(['done', 'skipped', 0])
    const { ports } = world()
    await advanceStepRun(plan(), 'r', ports)
    const late = await advanceStepRun(plan(), 'r', { ...ports, now: () => Date.now() + 8 * 24 * 3600_000 })
    expect(late).toMatchObject({ state: 'stopped', reason: 'the approval expired' })
  })

  it('does not ask for allowed targets, and only at the allowed revision', async () => {
    const allowance = grantAllowance(['reader@example.org'], 1)
    expect(allAllowed(allowance, 1, [])).toBe(false)
    expect(allAllowed(carryAllowance(allowance, 1, 2), 2, ['reader@example.org'])).toBe(true)
    for (const [revision, state] of [[1, 'done'], [2, 'waiting_for_approval']] as const) {
      const { ports } = world()
      const allowed = (s: { targets?: string[] }) => allAllowed(allowance, revision, s.targets ?? [])
      expect((await advanceStepRun(plan({ revision }), 'r', { ...ports, allowed })).state).toBe(state)
    }
  })

  it('never repeats a failed send, and says when it may have gone', async () => {
    for (const [error, maybeSent] of [[new TypeError('network'), true], [new NotAppliedError('refused'), undefined]] as const) {
      const { ports, fail, posted } = world()
      fail.post = error
      const allowed = () => true
      const first = await advanceStepRun(plan(), 'r', { ...ports, allowed })
      const again = await advanceStepRun(plan(), 'r', { ...ports, allowed })
      expect([first.state, first.maybeSent, again.state, posted()]).toEqual(['failed', maybeSent, 'failed', 1])
    }
  })

  it('sends at most once wherever the process dies', async () => {
    for (const approving of [false, true]) {
      for (let dieAfter = 0; dieAfter < 25; dieAfter++) {
        const { ports, disk, posted } = world()
        const run = async (p: StepRunPorts) => {
          const first = await advanceStepRun(plan(), 'r', p)
          if (first.state !== 'waiting_for_approval') return first
          return advanceStepRun(plan(), 'r', p, { approve: { stepId: 'post', fingerprint: first.waiting!.fingerprint } })
        }
        const allowed = () => !approving
        disk.dieAfter = dieAfter
        await run({ ...ports, allowed }).catch(() => {})
        disk.dieAfter = Infinity
        const end = await run({ ...ports, allowed })
        expect(posted()).toBeLessThanOrEqual(1)
        expect(end.state === "done" ? posted() === 1 : end.maybeSent, JSON.stringify({ approving, dieAfter, posted: posted(), state: end.state, reason: end.reason })).toBe(true)
      }
    }
  })
})
