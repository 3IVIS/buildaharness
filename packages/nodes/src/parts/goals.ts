// The goal tree: goals as threads with a status, the scheduler, the read view, steering and goal matching.
import { anything, code, effects, list, obj, oneOf, optional, part, port, reports, RUNTIME, str, note, bool } from './schema'

const suggestion = obj({ id: str, description: str, rationale: str, confidence: oneOf('high', 'medium', 'low'), promotion: oneOf('auto', 'pending_confirm', 'session_only'), createdAt: str }, ['id', 'description', 'rationale', 'confidence', 'promotion', 'createdAt'])
const status = oneOf('READY', 'ACTIVE', 'BLOCKED', 'PAUSED', 'DONE', 'ABANDONED')
const record = obj({ threads: list(obj({ id: str, status, mode: oneOf('drafting', 'awaiting_approval', 'active', 'done', 'abandoned'), successCriteria: str, tasks: list(anything), suggestions: list(suggestion), createdAt: str, updatedAt: str }, ['id', 'status', 'mode', 'successCriteria', 'tasks', 'createdAt', 'updatedAt'])), activeThreadId: { type: ['string', 'null'] }, createdAt: str, updatedAt: str }, ['threads', 'activeThreadId', 'createdAt', 'updatedAt'])
const newThread = code('newThread', 'Makes the app\'s own thread record from what the part knows of a new one: (init) => thread.', 'NewGoalThread')
const selection = obj({ record, activeThreadId: { type: ['string', 'null'] }, switched: bool }, ['record', 'activeThreadId', 'switched'])
const idArg = obj({ record, threadId: str }, ['record', 'threadId'])

export const goalParts = [
  part({
    id: 'parts.goal_tree',
    description: 'Goals kept as threads with a status, a mode, tasks and links to their siblings, and one focus pointer: the scheduler that gives one thread focus (at most one is ACTIVE), the read view over the record, what a message that arrives mid-task does to the goals (note, later, new goal, cancel), and which goal a message belongs to. The app\'s goal record type is a parameter; the app supplies the judgement of a message\'s scope and urgency.',
    kind: 'code',
    role: 'helper',
    implementation: {
      import: RUNTIME,
      exports: [
        'getActiveThread', 'tasksForGoal', 'readyThreads', 'mintConcurrentReadyThread', 'abandonThread', 'addThreadSuggestions', 'selectActiveThread', 'forceActivateThread', 'focusThread', 'startThread',
        'syncThreadFromTaskGraph', 'classifyThreadVisibility', 'summarizeGoalTasks', 'goalThreadView', 'goalGraphView', 'createGoalTreeStore', 'matchGoalIdentity', 'chooseGoalForMessage', 'reconcileSteering', 'GOAL_MATCH_PROMPT',
      ],
      types: ['GoalStatus', 'GoalSiblingRelation', 'GoalMode', 'GoalTaskStatus', 'GoalTask', 'GoalSuggestion', 'GoalThreadBase', 'GoalGraphBase', 'NewGoalThreadInit', 'SchedulerSelection', 'TaskGraphTask', 'GoalThreadVisibility', 'GoalTaskSummary', 'GoalThreadView', 'GoalGraphView', 'GoalTreeStoreOptions', 'GoalTreeStore', 'GoalCandidate', 'GoalIdentityMatchResult', 'SteeringScope', 'SteeringUrgency', 'SteeringDecision'],
    },
    operations: [
      { export: 'getActiveThread', description: 'The thread that has focus: found by the pointer, and only when its own status is still ACTIVE.', input: obj({ record }, ['record']), code: [] },
      { export: 'tasksForGoal', description: 'The tasks of one goal.', input: obj({ record, goalId: str }, ['record', 'goalId']), code: [], output: list(anything) },
      { export: 'readyThreads', description: 'The threads the scheduler could give focus: READY and not being drafted or waiting for approval.', input: obj({ record }, ['record']), code: [], output: list(anything) },
      { export: 'selectActiveThread', description: 'A thread that has focus keeps it; with none, the READY thread that has waited longest gets it; with none eligible nothing changes.', input: obj({ record }, ['record']), code: [], output: selection, returns: 'SchedulerSelection' },
      { export: 'forceActivateThread', description: 'Focus on a thread now when it is eligible; otherwise the ordinary selection.', input: idArg, code: [], output: selection, returns: 'SchedulerSelection' },
      { export: 'focusThread', description: 'The user\'s switch to a goal: a READY, PAUSED or drafting thread gets focus (a drafting one becomes active) and the one that had it is paused. A BLOCKED, DONE, ABANDONED or focused thread is left as it is.', input: idArg, code: [], output: selection, returns: 'SchedulerSelection' },
      { export: 'startThread', description: 'A new goal that takes focus at once; the one that had it is paused and linked as a concurrent sibling. The text is cut to one short line.', input: obj({ record, description: str }, ['record', 'description']), code: [newThread], output: selection, returns: 'SchedulerSelection' },
      { export: 'mintConcurrentReadyThread', description: 'A separate new goal, READY in drafting mode, never given focus; the thread to pause, when ACTIVE, is paused and linked to it.', input: obj({ record, description: str, pauseThreadId: str }, ['record', 'description']), code: [newThread], output: record },
      { export: 'abandonThread', description: 'Marks a thread ABANDONED; it stays in the list as a trail.', input: idArg, code: [], output: record },
      { export: 'addThreadSuggestions', description: 'Appends next-step suggestions to a thread, skipping ones it already has (trimmed, any case) and session-only ones.', input: obj({ record, threadId: str, suggestions: list(suggestion) }, ['record', 'threadId', 'suggestions']), code: [], output: record },
      { export: 'syncThreadFromTaskGraph', description: 'Copies the task statuses of a run onto a thread by id; the thread is DONE when every task not cancelled is COMPLETE (an empty list is not done).', input: obj({ record, threadId: str, taskGraphTasks: list(obj({ id: str, status: str, description: str, depends_on: list(str), risk_level: oneOf('LOW', 'MEDIUM', 'HIGH') }, ['id', 'status'])) }, ['record', 'threadId', 'taskGraphTasks']), code: [], output: record },
      { export: 'goalGraphView', description: 'A read-only view of the record: each thread with its visibility bucket (suggested, done, fresh, carried over), task counts and suggestions; the empty view for none.', input: obj({ record }), code: [], returns: 'GoalGraphView' },
      { export: 'reconcileSteering', description: 'What a message that arrives mid-task does to the goals, given its scope and urgency: note it in the running turn, run it later, make a new goal (with focus at once when urgent and eligible), or cancel the current one.', input: obj({ record, message: str, scope: oneOf('SAME_TASK', 'SAME_GOAL_NEW_TASK', 'NEW_GOAL', 'CANCEL_CURRENT'), urgency: oneOf('IMMEDIATE', 'DEFERRED') }, ['record', 'message', 'scope', 'urgency']), code: [newThread], output: obj({ to: oneOf('note', 'later'), record, cancelCurrent: bool }, ['to']), returns: 'SteeringDecision' },
      { export: 'matchGoalIdentity', description: 'Whether a message continues one of the candidate goals. One model call, only when there is a candidate.', input: obj({ message: str, candidates: list(obj({ id: str, description: str }, ['id', 'description'])), model: str, system: str }, ['message', 'candidates']), code: [code('llmClient', 'The model.', 'ILLMClient'), optional('onUsage', 'Receives the token usage.')], output: obj({ matchedGoalId: { type: ['string', 'null'] }, ambiguous: bool }, ['matchedGoalId', 'ambiguous']), returns: 'GoalIdentityMatchResult' },
      { export: 'chooseGoalForMessage', description: 'Which goal a message belongs to: a match gives that thread focus, no match or an ambiguous one starts a new thread, no open thread means no model call. Returns the thread and the record to save (none when nothing changed).', input: obj({ record, message: str }, ['record', 'message']), code: [code('match', 'The matcher: (message, candidates) => result.'), newThread], output: obj({ threadId: str, record }, []) },
      { export: 'createGoalTreeStore', description: 'The record of each session kept in memory and, optionally, as a file (the file wins on load; a corrupt file is logged and ignored); an older kind of state is migrated once.', input: obj({ logPrefix: str, noun: str }), code: [code('memory', 'The memory store (MemoryAdapter).', 'MemoryAdapter'), code('memoryKey', 'The memory key of a session: (sessionId) => string.'), code('parse', 'Checks a record read from memory.'), optional('files', 'A keyed record store for the file copy.', 'KeyedRecordStore'), optional('migrateLegacy', 'Builds a record from older state when a session has none.')], returns: 'GoalTreeStore' },
      { export: 'createGoalTreeStore', method: 'load', description: 'A session\'s record, or null.', input: obj({ sessionId: str }, ['sessionId']), code: [], output: { anyOf: [record, { type: 'null' }] } },
      { export: 'createGoalTreeStore', method: 'save', description: 'Write the record to the file (a failure is logged) and to memory.', input: obj({ sessionId: str, record }, ['sessionId', 'record']), code: [] },
      { export: 'createGoalTreeStore', method: 'remove', description: 'Delete the record from memory and the file; never throws on the file.', input: obj({ sessionId: str }, ['sessionId']), code: [] },
    ],
    ports: [port('memory', 'MemoryAdapter', 'Where each session\'s record is kept.', { nodePort: 'storage' }), port('llmClient', 'ILLMClient', 'The model that matches a message to a goal.', { nodePort: 'model' })],
    modelCalls: '0, or 1 for each goal match',
    effects: effects('reversible', ['one goal record per session in memory and, optionally, a file']),
    approval: 'none',
    failure: reports('The scheduler, view and reconcile functions return a new record and do not throw on a well-formed one. A failed goal match, an unknown id and an ambiguous answer all mean no match. A failed file write is logged and the memory record is still written.', ['no match'], ['Error']),
    limits: 'Judging a message\'s scope and urgency, next-step proposals and the plan record are the app\'s. Time and ids come from Date and crypto.randomUUID, so a test fixes them. One writer at a time per session: no lock.',
    docs: note('Goal tree'),
  }),
]
