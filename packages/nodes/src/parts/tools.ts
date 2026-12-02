// Tool use in a turn: the control plane that turns tool outcomes into a live control state. The manifest of an app's tools is the design's `tools` section.
import { bool, code, effects, list, num, obj, oneOf, optional, part, port, reports, RUNTIME, str, note } from './schema'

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
    implementation: { import: RUNTIME, exports: ['stepToolLoop', 'runToolIterations', 'withFallbackReply', 'summarizeWhenOutOfSteps', 'persistPausedLoop', 'looksLikeUnparsedToolCall', 'withUserMessage', 'fallbackFinalReply', 'EMPTY_REPLY_NUDGE', 'OUT_OF_STEPS_NUDGE', 'UNPARSED_TOOL_CALL_PATTERN'], types: ['ToolLoopStepPorts', 'ToolLoopStep', 'ToolLoopRunOptions', 'ToolLoopHooks', 'ToolLoopOutcome', 'ToolLoopGateDecision', 'StageOutcome', 'PausedResult', 'PauseStore'] },
    operations: [
      { export: 'stepToolLoop', description: 'One iteration: one model call and what follows from it. Not done means another iteration is needed.', input: obj({ dispatchedAnyToolCall: bool }), code: [code('messages', 'The conversation so far (a list of chat messages); changed in place.'), code('ports', 'The model (llm), tools, gate, execution, staging (approvals) and hooks.', 'ToolLoopStepPorts')], output: obj({ done: bool, result: obj({ kind: oneOf('final', 'needs_approval', 'escalated') }), deadEndStopped: bool }), returns: 'ToolLoopStep' },
      { export: 'runToolIterations', description: 'The bounded loop over steps, with the fallback reply for an empty answer and the last summary call when the steps run out.', input: obj({ maxIterations: num, initialDispatched: bool, summarizeWhenOutOfSteps: bool }, ['maxIterations']), code: [code('messages', 'The conversation (a list of chat messages).'), code('step', 'One iteration, usually stepToolLoop with the app ports.'), code('sources', 'The sources collected so far; kept in place.'), optional('onToken', 'Receives the answer as it is shown.'), optional('actions', 'Approved actions already carried out this turn, for the fallback reply.')], output: obj({ result: obj({ kind: oneOf('final', 'needs_approval', 'escalated') }), iterationsUsed: num }) },
      { export: 'persistPausedLoop', description: 'When the loop paused on a staged call it dispatched itself, save what is needed to continue and strip the resume handle from the result.', input: obj(), code: [code('result', 'The loop result.'), code('save', '{ store: PauseStore, key(id), state(resume) }: where a paused loop is kept (the pause store port).')], output: obj({ kind: oneOf('final', 'needs_approval', 'escalated') }) },
      { export: 'looksLikeUnparsedToolCall', description: 'Whether a reply holds tool-call syntax the client could not turn into a call.', input: obj({ content: str }, ['content']), code: [], output: bool },
      { export: 'fallbackFinalReply', description: 'The reply for a model that returned nothing twice, built from what is on record.', input: obj({ actions: list(str) }), code: [], output: str },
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
