// One turn through the 11-layer harness: run or resume with a stored checkpoint and a cap on resume attempts.
import { code, effects, list, obj, oneOf, part, port, reports, RUNTIME, str, note } from './schema'

export const harnessParts = [
  part({
    id: 'parts.harness_turn',
    description: 'Runs one turn through the 11-layer harness and returns it structured: completed with the harness result, or paused with its checkpoint. Keeps the checkpoint at every iteration, resumes the run a crash or a pause left behind, counts resume attempts before each try and discards a checkpoint that has failed twice, and cleans up checkpoint and counter when the turn ends for good. Collects the layer reports and the last verification result.',
    kind: 'code',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['runHarnessTurn', 'discardPausedHarnessRun', 'harnessTurnRunId', 'resumeAttemptsKey', 'RESUME_ATTEMPT_CAP'], types: ['HarnessTurnParams', 'HarnessTurnOutcome', 'HarnessTurnStores'] },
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
]
