import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { advanceRoutineRun, createRoutineRun, routinePlan, type RoutineRunPorts } from './compile.js'
import { createRoutine, readRoutineRun } from './model.js'
import { applyRoutineOperations } from './operations.js'

function watch() {
  const built = applyRoutineOperations(createRoutine({ id: 'watch_1', name: 'Price watch' }), [
    { op: 'add_step', id: 'page', step: { type: 'fetch_page', url: 'https://example.com/price' } },
    { op: 'add_step', id: 'new', step: { type: 'changed_since_last', input: 'page' } },
    { op: 'add_step', id: 'draft', step: { type: 'write_email', instructions: 'say the price', inputs: ['page'], onlyIf: 'new' } },
    { op: 'add_step', id: 'send', step: { type: 'send_email', draft: 'draft', to: ['sam@example.com'], onlyIf: 'new' } },
  ])
  if (!built.ok) throw new Error(built.reasons[0]!.reason)
  return built.routine
}

function world() {
  const ran: { nodeId: string; input: unknown; config: unknown }[] = []
  const ports: RoutineRunPorts = {
    store: new InMemoryAdapter(),
    nodes: {
      check: () => [],
      describe: (id: string) => ({ fingerprint: id, rerunSafe: id !== 'routine.send_email' }) as never,
      run: async ({ nodeId, input, config }) => {
        ran.push({ nodeId, input, config })
        return nodeId === 'routine.changed_since_last' ? { yes: true } : { text: nodeId }
      },
    },
  }
  return { ports, ran, sent: () => ran.filter((r) => r.nodeId === 'routine.send_email') }
}

describe('a routine run', () => {
  it('gives each step its typed parameters and waits before the send', async () => {
    const routine = watch()
    expect(routinePlan(routine).steps.map((s) => !!s.targets)).toEqual([false, false, false, true])
    const { ports, sent, ran } = world()
    const first = await advanceRoutineRun(routine, createRoutineRun(routine, { id: 'r1', trigger: 'person', now: 1 }), ports)
    expect(first.run.state).toBe('waiting_for_approval')
    expect(readRoutineRun(first.run).ok).toBe(true)
    expect(ran[0]!.config).toEqual({ url: 'https://example.com/price' })
    const approve = { stepId: 'send', fingerprint: first.waiting!.fingerprint }
    const done = await advanceRoutineRun(routine, first.run, ports, { approve })
    expect(done.run.state).toBe('done')
    expect(sent()).toMatchObject([{ input: { draft: { text: 'routine.write_email' } }, config: { to: ['sam@example.com'] } }])
    // the ended record alone stops a repeat, also with the stored flow gone
    await advanceRoutineRun(routine, done.run, { ...ports, store: new InMemoryAdapter() }, { approve })
    expect(sent()).toHaveLength(1)
  })

  it('refuses an approval after an edit', async () => {
    const routine = watch()
    const { ports, sent } = world()
    const first = await advanceRoutineRun(routine, createRoutineRun(routine, { id: 'r1', trigger: 'person', now: 1 }), ports)
    const edited = applyRoutineOperations(routine, [{ op: 'update_step', id: 'send', set: { to: ['eve@example.com'] } }])
    if (!edited.ok) throw new Error('edit')
    const after = await advanceRoutineRun(edited.routine, first.run, ports, { approve: { stepId: 'send', fingerprint: first.waiting!.fingerprint } })
    expect(after.run.state).toBe('stopped')
    expect(sent()).toHaveLength(0)
  })

  it('sends unasked only to allowed recipients, as the routine stands when it gets there', async () => {
    const routine = { ...watch(), allowance: { recipients: ['sam@example.com'], revision: 1 } }
    for (const [current, state] of [[routine, 'done'], [watch(), 'waiting_for_approval']] as const) {
      const { ports } = world()
      const run = createRoutineRun(routine, { id: 'r1', trigger: 'schedule', now: 1 })
      expect((await advanceRoutineRun(routine, run, { ...ports, current: () => current })).run.state).toBe(state)
    }
  })
})
