// Tool use in a turn: the control plane that turns tool outcomes into a live control state. The manifest of an app's tools is the design's `tools` section.
import { anything, bool, code, effects, list, num, obj, oneOf, optional, part, port, reports, RUNTIME, str, note } from './schema'

const outcome = obj({ toolName: str, ok: bool, negative: bool, callKey: str, summary: str }, ['toolName', 'ok', 'summary'])

export const toolParts = [
  part({
    id: 'parts.tool_control_plane',
    description: 'Keeps one turn\'s tool outcomes and resolves a live control state from them, so the tool gate refuses a retry loop: eight counted failures deny, the ninth call is refused. A call that found nothing is free twice, then counts.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['createTurnControlPlaneState', 'recordToolOutcome', 'moreRestrictiveControlState', 'toolAvailabilityManifest', 'toolManifestFromDesign'], types: ['TurnControlPlaneState', 'ToolOutcome', 'DesignedTool', 'ControlState'] },
    operations: [
      { export: 'createTurnControlPlaneState', description: 'A fresh state for one turn, over the names of the tools the turn may use.', input: obj({ toolNames: list(str), pinNormal: bool }, ['toolNames']), code: [], returns: 'TurnControlPlaneState' },
      { export: 'recordToolOutcome', description: 'Record one call\'s outcome and resolve the control state again.', input: obj({ outcome }, ['outcome']), code: [code('state', 'The turn\'s state.', 'TurnControlPlaneState')], output: obj({ permission: oneOf('ALLOW', 'DENY'), execution_mode: str, escalation: str }), returns: 'ControlState' },
      { export: 'moreRestrictiveControlState', description: 'Whichever of two control states restricts tool use more; a tie keeps the first.', input: obj({ a: obj(), b: obj() }, ['a', 'b']), code: [], returns: 'ControlState' },
      { export: 'toolManifestFromDesign', description: 'The tool manifest the tool gate reads, from the `tools` section of a design: each tool with its effect and its effect class.', input: obj({ tools: obj() }, ['tools']), code: [], output: obj() },
      { export: 'toolAvailabilityManifest', description: 'Every named tool as available.', input: obj({ toolNames: list(str) }, ['toolNames']), code: [], output: obj() },
    ],
    effects: effects('none'),
    failure: reports('Never throws for a tool outcome. With pinNormal the state records but stays at allow.', []),
    limits: 'In memory and for one turn: a resumed turn starts again. It does not decide; the tool gate does.',
    docs: note('Tool control plane'),
  }),
  part({
    id: 'parts.tool_loop',
    description: 'The generic half of a tool-using turn: ask the model, gate each proposed call, run it, record the outcome, feed it back, and stop with a final answer, a pause for approval or an escalation. Nudges once on an empty reply, never shows leaked tool-call syntax, streams the final answer, and makes one tool-less summary call when the steps run out.',
    kind: 'code',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['stepToolLoop', 'runToolIterations', 'withFallbackReply', 'summarizeWhenOutOfSteps', 'persistPausedLoop', 'looksLikeUnparsedToolCall', 'withUserMessage', 'fallbackFinalReply', 'EMPTY_REPLY_NUDGE', 'OUT_OF_STEPS_NUDGE', 'UNPARSED_TOOL_CALL_PATTERN', 'trimmedAverage', 'nextItemBudget', 'buildBatchBudgetTrace', 'batchItemPrompt', 'deadEndStopRule', 'resolutionFromSubLoop', 'batchProbeCount', 'projectBatch', 'batchConfirmationReason', 'resolveRemainingBatchItems', 'synthesizeBatchReply', 'runInvestigation', 'BATCH_PROBE_ITEM_CAP', 'BATCH_PER_ITEM_FLOOR', 'BATCH_SLACK_FACTOR', 'BATCH_LARGE_PROJECTION_THRESHOLD', 'BATCH_ABSOLUTE_TURN_CEILING', 'BATCH_DEAD_END_WINDOW', 'INVESTIGATION_WALK_CAP', 'INVESTIGATION_WALK_MAX_DEPTH'], types: ['ToolLoopStepPorts', 'ToolLoopStep', 'ToolLoopRunOptions', 'ToolLoopHooks', 'ToolLoopOutcome', 'ToolLoopGateDecision', 'StageOutcome', 'PausedResult', 'PauseStore', 'BatchBudgetState', 'BatchItemStatus', 'GenericBatchItemResolution', 'BatchBudgetTrace', 'BatchSubLoopResult', 'InvestigationPorts'] },
    operations: [
      { export: 'stepToolLoop', description: 'One iteration: one model call and what follows from it. Not done means another iteration is needed.', input: obj({ dispatchedAnyToolCall: bool }), code: [code('messages', 'The conversation so far (a list of chat messages); changed in place.'), code('ports', 'The model (llm), tools, gate, execution, staging (approvals) and hooks.', 'ToolLoopStepPorts')], output: obj({ done: bool, result: obj({ kind: oneOf('final', 'needs_approval', 'escalated') }), deadEndStopped: bool }), returns: 'ToolLoopStep' },
      { export: 'runToolIterations', description: 'The bounded loop over steps, with the fallback reply for an empty answer and the last summary call when the steps run out.', input: obj({ maxIterations: num, initialDispatched: bool, summarizeWhenOutOfSteps: bool }, ['maxIterations']), code: [code('messages', 'The conversation (a list of chat messages).'), code('step', 'One iteration, usually stepToolLoop with the app ports.'), code('sources', 'The sources collected so far; kept in place.'), optional('onToken', 'Receives the answer as it is shown.'), optional('actions', 'Approved actions already carried out this turn, for the fallback reply.')], output: obj({ result: obj({ kind: oneOf('final', 'needs_approval', 'escalated') }), iterationsUsed: num }) },
      { export: 'persistPausedLoop', description: 'When the loop paused on a staged call it dispatched itself, save what is needed to continue and strip the resume handle from the result.', input: obj(), code: [code('result', 'The loop result.'), code('save', '{ store: PauseStore, key(id), state(resume) }: where a paused loop is kept (the pause store port).')], output: obj({ kind: oneOf('final', 'needs_approval', 'escalated') }) },
      { export: 'looksLikeUnparsedToolCall', description: 'Whether a reply holds tool-call syntax the client could not turn into a call.', input: obj({ content: str }, ['content']), code: [], output: bool },
      { export: 'fallbackFinalReply', description: 'The reply for a model that returned nothing twice, built from what is on record.', input: obj({ actions: list(str) }), code: [], output: str },
      { export: 'trimmedAverage', description: 'The average of per-item call counts, one lowest and one highest dropped once there are three, so one odd item cannot swing the projection.', input: obj({ counts: list(num) }, ['counts']), code: [], output: num },
      { export: 'nextItemBudget', description: 'The allowance of the next batch item: the calibrated average, floored, with slack on top.', input: obj({ callsPerItemHistory: list(num), perItemFloor: num, slackFactor: num, absoluteTurnCeiling: num }, ['callsPerItemHistory', 'perItemFloor', 'slackFactor', 'absoluteTurnCeiling']), code: [], output: num },
      { export: 'buildBatchBudgetTrace', description: 'The measurement of a batch turn (calls per item, projected and used totals, each item\'s outcome), for tuning the ceiling, floor and slack.', input: obj({ itemCount: num, projectedTotal: num, resolutions: anything }, ['itemCount', 'projectedTotal', 'resolutions']), code: [], output: obj(), returns: 'BatchBudgetTrace' },
      { export: 'batchItemPrompt', description: 'The prompt that scopes a sub-loop to one item of a batch.', input: obj({ item: str, totalItems: num }, ['item', 'totalItems']), code: [], output: str },
      { export: 'deadEndStopRule', description: 'The stop rule of one item\'s sub-loop: after each tool result, stop once the last window results of the tracked tools were all dead ends. Its state is its own.', input: obj({ window: num }), code: [code('isTracked', 'Whether a tool\'s results count.'), code('isDeadEnd', 'Whether a result is a dead end.')], output: anything },
      { export: 'resolutionFromSubLoop', description: 'A sub-loop\'s result as the item\'s resolution: found, not found (dead end, or a call that needs approval), or truncated while still productive.', input: obj({ item: str, outcome: anything, window: num }, ['item', 'outcome']), code: [], output: obj(), returns: 'GenericBatchItemResolution' },
      { export: 'batchProbeCount', description: 'How many items a batch probes first: one of three, otherwise two.', input: obj({ itemCount: num }, ['itemCount']), code: [], output: num },
      { export: 'projectBatch', description: 'The projection of the remaining items from the probes\' real cost, and whether it is large enough to need confirmation first.', input: obj({ probes: anything, remainingCount: num }, ['probes', 'remainingCount']), code: [], output: obj({ projectedTotal: num, needsConfirmation: bool }, ['projectedTotal', 'needsConfirmation']) },
      { export: 'batchConfirmationReason', description: 'The confirmation question for a large projection.', input: obj({ projectedTotal: num, remainingCount: num }, ['projectedTotal', 'remainingCount']), code: [], output: str },
      { export: 'resolveRemainingBatchItems', description: 'Every remaining item in its own sub-loop, one at a time, each allowance recalibrated on the ones before, stopping once the turn-wide ceiling is spent. Gives every resolution and the items never attempted.', input: obj({ probedResults: anything, remainingItems: list(str) }, ['probedResults', 'remainingItems']), code: [code('resolveItem', 'Resolves one item within a budget: (item, budget, allItems) -> resolution.')], output: obj({ resolutions: anything, notAttempted: list(str) }, ['resolutions', 'notAttempted']) },
      { export: 'synthesizeBatchReply', description: 'One final reply from every item\'s findings; items never attempted are appended as a plain list so none is dropped.', input: obj({ userMessage: str, systemPrompt: str, resolutions: anything, notAttempted: list(str), options: obj() }, ['userMessage', 'systemPrompt', 'resolutions', 'notAttempted', 'options']), code: [code('llm', 'The model (callChat).'), optional('onToken', 'Receives the reply as it is written.')], output: str },
      { export: 'runInvestigation', description: 'A bounded, strictly read-only investigation: one web search and one reminder listing from the question alone, then a bounded breadth-first read of the workspace. A throwing or empty call is skipped.', input: obj({ req: anything }, ['req']), code: [code('ports', 'call, has, allowed and an optional onError.', 'InvestigationPorts')], output: anything },
    ],
    ports: [
      port('ports', 'ToolLoopStepPorts', 'What the loop needs from the app, as one object: `llm` (the model; its callChatStructured may take backend gate hooks), `tools` (the definitions offered), `gate` (allow, deny or require_approval, usually the tool gate over the control plane), `execute`, `stage` (the approvals: calls that pause for a person, or that a backend already staged; the loop never approves) and `hooks`.'),
      port('save', undefined, 'Where a paused loop is kept (`pauseStore`: any `{ set(key, value) }`, a SettingsStore or memory adapter fits).', { required: false }),
    ],
    modelCalls: '1+',
    effects: effects('reversible', ['the pause record, through the pause store']),
    approval: 'caller',
    failure: reports('A tool that throws is a result the model sees, not an error of the loop. A model call that throws is thrown. A reply that is empty twice becomes the fallback reply; steps used up end in a summary, or an escalation when the summary is empty.', ['final', 'needs_approval', 'escalated'], ['Error']),
    limits: 'What a tool is, how it runs, which calls stage and the pending-state format are the app\'s. One model call per iteration, plus one for the summary. Exports to a framework do not carry the loop yet (support is missing).',
    docs: note('Tool loop'),
  }),
]
