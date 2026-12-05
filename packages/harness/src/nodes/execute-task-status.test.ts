// Ported from adapter/tests/test_harness_h.py: execute() fails a task itself and leaves success to the driver.
import { describe, it, expect } from 'vitest'
import { execute } from './execute.js'
import { WorldModel } from '../state/world-model.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { MemoryState } from '../state/memory-state.js'
import { TaskGraph, type Task } from '../state/task-graph.js'

const task = (): Task => ({
  id: 't1', description: 'do it', status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 1, assigned_strategy: null,
})

async function run(toolFn: () => unknown) {
  const graph = new TaskGraph({ tasks: [task()] })
  const result = await execute({ change_type: 'read_only' } as never, toolFn, {
    worldModel: new WorldModel(), evidenceStore: new EvidenceStore(), taskGraph: graph, currentTask: graph.tasks[0], memoryState: new MemoryState(),
  })
  return { success: result.success, status: graph.getTask('t1')?.status }
}

describe('execute() and task status', () => {
  it('leaves a successful task as it was and marks a thrown one FAILED', async () => {
    expect(await run(() => 'ok')).toEqual({ success: true, status: 'PENDING' })
    expect(await run(() => { throw new Error('nope') })).toEqual({ success: false, status: 'FAILED' })
  })
})
