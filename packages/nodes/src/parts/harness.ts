// One turn through the 11-layer harness: run or resume with a stored checkpoint and a cap on resume attempts.
import { bool, code, effects, list, num, obj, oneOf, optional, part, port, reports, RUNTIME, str, note } from './schema'

export const harnessParts = [
  part({
    id: 'parts.harness_turn',
    description: 'Runs one turn through the 11-layer harness and returns it structured: completed with the harness result, or paused with its checkpoint. Keeps the checkpoint at every iteration, resumes the run a crash or a pause left behind, counts resume attempts before each try and discards a checkpoint that has failed twice, and cleans up checkpoint and counter when the turn ends for good. Collects the layer reports and the last verification result.',
    kind: 'code',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['runHarnessTurn', 'discardPausedHarnessRun', 'harnessTurnStatus', 'clearHarnessTurn', 'harnessTurnRunId', 'resumeAttemptsKey', 'RESUME_ATTEMPT_CAP'], types: ['HarnessTurnParams', 'HarnessTurnOutcome', 'HarnessTurnStores', 'HarnessTurnStatus'] },
    operations: [
      {
        export: 'runHarnessTurn',
        description: 'Run the turn, or resume the stored run of the session. An intentional pause (the options\' shouldPause) keeps the checkpoint; any other end, or a throw, removes it and the counter unless keepCheckpointOnError says to keep it. Errors (an escalation halt among them) are rethrown unchanged.',
        input: obj({}),
        code: [
          code('params', 'Everything as one object. `sessionId`, `objective`, `successCriteria`; the stores (`checkpointStore`, `memory`, optionally `experienceStore`); `options`, a function that builds the harness run options (the hooks and flags), called inside the guarded section so the part can add the run id, the checkpoint, the layer-activity and the verification wiring; `proposer`, the tool executor the harness drives each iteration (with the loop part\'s stepToolLoop inside, the 11 layers drive the tool calls); and the hooks `onCheckpoint` (each checkpoint, just before it is saved), `onCheckpointDiscarded`, `onFinished` (the outcome, for telemetry) and `keepCheckpointOnError` (for a thrown error, whether the checkpoint stays for a later resume: a question for the user).', 'HarnessTurnParams'),
        ],
        output: obj({ status: oneOf('paused', 'completed'), lastVerification: obj(), layerActivity: list(obj()) }, ['status', 'layerActivity']),
        returns: 'HarnessTurnOutcome',
      },
      { export: 'discardPausedHarnessRun', description: 'Drop the paused run of a session: its checkpoint and its attempt counter.', input: obj({ sessionId: str }, ['sessionId']), code: [code('stores', '{ checkpointStore, memory }.', 'HarnessTurnStores')] },
    ],
    ports: [
      port('params', 'HarnessTurnParams', 'The turn\'s parameters, with three stores among them: `checkpointStore` (where the run\'s checkpoint is kept, under `harness-checkpoint:turn:<sessionId>`), `memory` (the resume-attempt counter, under `resume-attempts:<sessionId>`) and `experienceStore` (what the recovery layer learns from and teaches; optional).'),
      port('stores', 'HarnessTurnStores', '`{ checkpointStore, memory }`, to drop a paused run.', { required: false }),
    ],
    modelCalls: '0',
    effects: effects('reversible', ['the harness checkpoint', 'the resume-attempt counter', 'the experience store, when learning is on']),
    failure: reports('A harness run that throws is rethrown after the cleanup; a pause is a result, not an error.', ['paused', 'completed'], ['Error']),
    limits: 'It adds no model call of its own: the layers\' calls come from the hooks in the options, which the app builds (each behind its own switch). It does not choose what a plan pause is, which facts seed the beliefs or how a classification maps to risk: those are the app\'s. The 11 layers are a Node library; a Python framework would need the service, so support stays missing in all four frameworks.',
    docs: note('Harness turn'),
  }),
  part({
    id: 'parts.harness_options',
    description: 'Puts the options of one harness run together. The harness takes one object with dozens of hooks and switches that an app wires from its own flags; the part holds how the object is built: a switch that is off leaves its key present with undefined (the harness reads that as not wired), a hook is built only when its condition holds, a group of keys exists only while its condition holds, entries apply in order, and the harness\'s layer reports and the supervisor\'s lines are forwarded as layer-activity events to the app\'s one event channel (a line cut to 200 characters). Typed over the options type the caller gives, so each key must be given what the harness expects.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['harnessOptionsBuilder', 'forwardLayerActivity', 'layerLine'], types: ['HarnessOptionEntry', 'HarnessOptionsBuilder', 'LayerReport', 'LayerEvent'] },
    operations: [
      { export: 'harnessOptionsBuilder', description: 'The typed helpers for one options type: set(key, value), gated(key, on, make), flag(key, on), group(on, make) and assemble(entries).', input: obj({}), code: [], returns: 'HarnessOptionsBuilder' },
      { export: 'forwardLayerActivity', description: 'The hook that passes each layer report to the app\'s event channel; nothing without a channel.', input: obj({}), code: [optional('emit', 'The app\'s event channel.')] },
      { export: 'layerLine', description: 'The layer-activity event for one line of a named layer, its reason cut to a length (default 200).', input: obj({ layer: str, fired: bool, reason: str, max: num }, ['layer', 'fired', 'reason']), code: [] },
    ],
    effects: effects('none'),
    failure: reports('Never throws on its own; a function the app gives is called only while its condition holds.', [], []),
    limits: 'Which hooks exist, the flags that switch them, what each hook does and the events are the app\'s: they are passed in. It adds no model call. Exports to a framework do not carry it (support is missing).',
    docs: note('Harness options'),
  }),
  part({
    id: 'parts.harness_checks',
    description: 'The semantic checks of one harness run, by name: a contradiction check, a change reviewer, a failure matcher, a criterion-coverage check, a constraint judge, a task-completion check, competing hypotheses with their judge, a reviewer revision, standing constraints and a token budget. Each check is one port, typed from the harness\'s own options, with one gate; a check whose gate is off is never read and leaves its key present with undefined, a group of keys exists only while its gate holds. Returns the entries by name for the options builder, so the app keeps the order of the keys.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['semanticCheckEntries'], types: ['SemanticChecks', 'SemanticCheckGates', 'SemanticCheckExtras', 'SemanticCheckEntries'] },
    operations: [
      { export: 'semanticCheckEntries', description: 'The entries for each semantic check by name, from the checks, the gates and the extras (the hooks and values that ride with a group).', input: obj({}), code: [code('o', 'The options builder of parts.harness_options.'), code('checks', 'One function per named check.', 'SemanticChecks'), code('gates', 'One switch per check; truthy wires it.', 'SemanticCheckGates'), optional('extras', 'The hooks and values that ride with a group.')], returns: 'SemanticCheckEntries' },
    ],
    effects: effects('none'),
    failure: reports('Never throws on its own; a check is called only while its gate holds.', [], []),
    limits: 'What each check asks the model, the flags and the plan behind the gates and the wording of notes are the app\'s. It adds no model call. Exports to a framework do not carry it (support is missing).',
    docs: note('Harness checks'),
  }),
  part({
    id: 'parts.plan_pacing',
    description: 'Paces a durable plan across turns as the harness\'s pause hook: the run stops right after a MEDIUM or HIGH risk step resolves, before the next is picked; once the plan is approved as a whole that pause is off and a task-count ceiling bounds how many resolved tasks one turn chains. A pause with nothing left to run is dropped, so no finished run\'s checkpoint is left for the next turn to resume.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createPlanPacing'], types: ['PacedTask', 'PlanPacingOptions'] },
    operations: [
      { export: 'createPlanPacing', description: 'The pause hook for a plan\'s tasks, with a function that says whether the plan is executing and the ceiling.', input: obj({}), code: [code('opts', '`tasks` ({ id, risk_level, status }), `executing` (read at each check), `ceiling`, optional `node`.', 'PlanPacingOptions')] },
    ],
    effects: effects('none'),
    failure: reports('Never throws.', [], []),
    limits: 'Which plan is active and how a risk is assigned are the app\'s. No model call. Exports to a framework do not carry it (support is missing).',
    docs: note('Plan pacing'),
  }),
]
