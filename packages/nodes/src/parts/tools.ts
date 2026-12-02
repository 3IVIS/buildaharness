// Tool use in a turn: the control plane that turns tool outcomes into a live control state. The manifest of an app's tools is the design's `tools` section.
import { bool, code, effects, list, obj, oneOf, part, reports, RUNTIME, str, note } from './schema'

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
]
