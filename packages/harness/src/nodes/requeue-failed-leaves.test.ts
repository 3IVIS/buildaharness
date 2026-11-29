// Ported from adapter/tests/test_harness_supervisor_s8.py: which failed tasks a redirect may re-queue.
import { describe, it, expect } from 'vitest'
import { requeueFailedLeaves } from './rollback-replan.js'
import { TaskGraph, type Task } from '../state/task-graph.js'

const task = (id: string, status: Task['status'], dependsOn: string[] = []): Task => ({
  id, description: id, status, risk_level: 'LOW', depends_on: dependsOn, parallel_write_domains: [],
  abstraction_level: 0, assigned_strategy: null,
})

describe('requeueFailedLeaves', () => {
  it('puts a lone failed leaf back to PENDING and marks the graph changed', () => {
    const graph = new TaskGraph({ tasks: [task('t1', 'FAILED')] })
    expect(requeueFailedLeaves(graph)).toBe(true)
    expect(graph.tasks[0].status).toBe('PENDING')
    expect(graph.changed).toBe(true)
  })

  it('leaves a failed task with a live dependent alone', () => {
    const graph = new TaskGraph({ tasks: [task('a', 'FAILED'), task('b', 'PENDING', ['a'])] })
    expect(requeueFailedLeaves(graph)).toBe(false)
    expect(graph.tasks[0].status).toBe('FAILED')
  })

  it('does nothing when nothing failed', () => {
    expect(requeueFailedLeaves(new TaskGraph({ tasks: [task('t1', 'COMPLETE')] }))).toBe(false)
  })
})
