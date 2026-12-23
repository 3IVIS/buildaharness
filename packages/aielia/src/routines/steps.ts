// The step types of a routine as registered nodes, `routine.<type>`: a thin mapping onto the shared code steps. A step
// type that is not here (or given in `more`) fails the run by name. No node:* and no DOM imports: the host gives the
// ports (web, search, memory between runs, notifying, notes).
import { createCodeSteps, createFunctionNodes } from '@buildaharness/runtime'
import type { CodeStepPorts, FunctionNode, NodeHost } from '@buildaharness/runtime'
import { routineNodeId } from './compile.js'
import type { RoutineRun, RoutineStepType } from './model.js'

export type RoutineStepPorts = Omit<CodeStepPorts, 'runId' | 'scope' | 'remember'>

export function createRoutineNodes(
  run: Pick<RoutineRun, 'id' | 'routineId' | 'trigger'>,
  ports: RoutineStepPorts,
  more: Partial<Record<RoutineStepType, FunctionNode>> = {},
): NodeHost {
  // a test run compares with what was seen and leaves it, so the next real run still reports the change
  const code = createCodeSteps({ ...ports, runId: run.id, scope: run.routineId, remember: run.trigger !== 'test' })
  const types: Partial<Record<RoutineStepType, FunctionNode>> = {
    fetch_page: code.fetchPage,
    changed_since_last: code.changedSince,
    web_search: code.webSearch,
    notify: code.notify,
    save_note: code.saveNote,
    ...more,
  }
  return createFunctionNodes(Object.fromEntries(Object.entries(types).map(([type, node]) => [routineNodeId(type as RoutineStepType), node])))
}
