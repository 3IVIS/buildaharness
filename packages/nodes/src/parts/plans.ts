// Durable plans of a session: the record, its state machine, progress and task edits, over the keyed record store.
import { anything, bool, code, effects, list, num, obj, oneOf, optional, part, port, reports, RUNTIME, str, note } from './schema'

const status = oneOf('PENDING', 'RUNNING', 'COMPLETE', 'FAILED', 'BLOCKED', 'HUMAN_REQUIRED')
const statuses = list(obj({ id: str, status }, ['id', 'status']))
const sessionArg = obj({ sessionId: str }, ['sessionId'])
const planArg = obj({ sessionId: str, plan: anything }, ['sessionId', 'plan'])
const position = obj({ templateName: str, stepIndex: num, stepCount: num, currentTaskDescription: str, completionPct: num }, ['stepIndex', 'stepCount', 'currentTaskDescription', 'completionPct'])

export const plansParts = [
  part({
    id: 'parts.plans',
    description: 'Durable plans of a session, over a record type the app passes in (it must carry templateName, successCriteria, tasks, mode, executingOnPlan, planApprovalId and updatedAt; any other field is kept). The store keeps the record in memory with an optional mirror of JSON files and a text view, the mirror winning on load. The state machine is drafting, awaiting approval (a fresh approval id), active, done (every task complete) and abandoned; a run folds task statuses and notes into the record; one task can be cancelled (complete and flagged, so dependents run) or reworded; progress is a percent that ignores cancelled tasks, a position and the next pending task.',
    kind: 'code',
    role: 'wiring',
    implementation: {
      import: RUNTIME,
      exports: ['createPlanStore', 'updatePlanFromRun', 'planCompletionPct', 'computePlanPosition', 'nextPendingTask', 'formatPlanProgress', 'stagedPlan', 'activatedPlan', 'abandonedPlan', 'cancelledTaskPlan', 'editedTaskPlan', 'hasPlanTasks'],
      types: ['PlanTaskStatus', 'PlanMode', 'PlanTaskBase', 'PlanRecordBase', 'PlanPositionOf', 'PlanFileMirror', 'PlanStoreOptions', 'PlanStore'],
    },
    operations: [
      { export: 'createPlanStore', description: 'The plan store of an app over its memory, with an optional mirror of files.', input: obj({ keyPrefix: str, label: str }), code: [code('memory', 'Where the record is kept (MemoryAdapter).', 'MemoryAdapter'), optional('mirror', 'The files mirror: backend (FsBackend), dir, jsonSuffix and an optional text view (suffix, render). Left out, memory alone is the store.', 'PlanFileMirror'), optional('validate', 'Whether a stored value is a plan record.'), optional('upgrade', 'Maps a stored record of an older format to the current one.'), optional('now', 'The time stamp of a change.')], returns: 'PlanStore' },
      { export: 'createPlanStore', method: 'load', description: 'The stored plan whatever its mode; a valid mirror file wins and memory catches up. Null when none.', input: sessionArg, code: [], output: anything },
      { export: 'createPlanStore', method: 'loadActive', description: 'The stored plan only while it is active.', input: sessionArg, code: [], output: anything },
      { export: 'createPlanStore', method: 'save', description: 'Write the mirror first (a failure is logged, not thrown), then memory.', input: planArg, code: [] },
      { export: 'createPlanStore', method: 'stage', description: 'Move to awaiting approval with a fresh approval id, and save.', input: planArg, code: [], output: anything },
      { export: 'createPlanStore', method: 'activate', description: 'Move to active and executing, clear the approval id, and save.', input: planArg, code: [], output: anything },
      { export: 'createPlanStore', method: 'abandon', description: 'Move to abandoned and not executing, and save.', input: planArg, code: [] },
      { export: 'createPlanStore', method: 'cancelTask', description: 'Cancel one task (complete and flagged so dependents run), and save.', input: obj({ sessionId: str, plan: anything, taskId: str }, ['sessionId', 'plan', 'taskId']), code: [], output: anything },
      { export: 'createPlanStore', method: 'editTask', description: 'Reword one task without completing it, and save.', input: obj({ sessionId: str, plan: anything, taskId: str, description: str }, ['sessionId', 'plan', 'taskId', 'description']), code: [], output: anything },
      { export: 'createPlanStore', method: 'recordRun', description: 'Fold a run\'s task statuses and notes into the plan and save; every task complete makes it done.', input: obj({ sessionId: str, plan: anything, taskStatuses: statuses, taskNotes: obj() }, ['sessionId', 'plan', 'taskStatuses']), code: [], output: anything },
      { export: 'createPlanStore', method: 'deleteFiles', description: 'Remove the mirrored files of a session; never throws.', input: sessionArg, code: [] },
      { export: 'updatePlanFromRun', description: 'The plan with a run\'s statuses folded in (RUNNING rests as PENDING; a note lives while the task stays FAILED), without saving.', input: obj({ plan: anything, taskStatuses: statuses, taskNotes: obj() }, ['plan', 'taskStatuses']), code: [], output: anything },
      { export: 'planCompletionPct', description: 'Percent complete, cancelled tasks counted on neither side.', input: obj({ plan: anything }, ['plan']), code: [], output: num },
      { export: 'computePlanPosition', description: 'Which step a possibly mid-run status list stands at.', input: obj({ plan: anything, taskStatuses: statuses }, ['plan', 'taskStatuses']), code: [], output: position, returns: 'PlanPositionOf' },
      { export: 'nextPendingTask', description: 'The next task that is not complete, or null.', input: obj({ plan: anything }, ['plan']), code: [], output: anything },
      { export: 'formatPlanProgress', description: 'The plan\'s progress as text.', input: obj({ plan: anything }, ['plan']), code: [], output: str },
      { export: 'hasPlanTasks', description: 'Whether a value has the shape every plan record needs (the check on a file edited by hand).', input: obj({ value: anything }, ['value']), code: [], output: bool },
    ],
    ports: [port('memory', 'MemoryAdapter', 'Where the plan record is kept.')],
    effects: effects('reversible', ['one plan record per session in memory', 'optionally one JSON file and one text view per session']),
    approval: 'none',
    failure: reports('A mirror that cannot be written or read is logged and the memory record is used; a wrong-shaped file is ignored. Memory failures throw.', [], ['Error']),
    limits: 'It keeps and moves the record; drafting a plan, showing it for approval, running its tasks and matching a message to a task stay with the app. Approval is the app\'s: stage only mints the id that ties an answer to the snapshot. Support in the frameworks is missing.',
    docs: note('Durable plans'),
  }),
]
