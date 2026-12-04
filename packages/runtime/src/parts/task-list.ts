/**
 * Part: a flat task-spec list as the harness's tasks. A task's own risk level is used when it has one; else the fallback (one level for all, or
 * a function of the description). A status defaults to PENDING; a resumed plan passes its real statuses, completed ones included, so a
 * dependency that is already done still counts as satisfied.
 */
import type { Task } from '@buildaharness/harness'

export interface TaskSpec {
  id: string
  description: string
  depends_on: string[]
  status?: Task['status']
  riskLevel?: Task['risk_level']
}

export function toTaskList(tasks: TaskSpec[], fallbackRiskLevel: Task['risk_level'] | ((description: string) => Task['risk_level'])): Task[] {
  return tasks.map((t): Task => ({
    id: t.id,
    description: t.description,
    status: t.status ?? 'PENDING',
    risk_level: t.riskLevel ?? (typeof fallbackRiskLevel === 'function' ? fallbackRiskLevel(t.description) : fallbackRiskLevel),
    depends_on: t.depends_on,
    parallel_write_domains: [],
    abstraction_level: 0,
    assigned_strategy: null,
  }))
}
