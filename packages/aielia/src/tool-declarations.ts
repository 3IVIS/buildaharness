/**
 * What the model is told about the chat tools, built from the `tools` section of `chat-tools.design.json` (the same data shape a design's
 * `tools` has) by the runtime's `tool_control_plane` part (`toolDefinitionFromDesign`, `declaredToolDefinition`). The data is one file, with
 * each tool's gate class next to its words; this module only binds the part to it and keeps the names the app already imports.
 *
 * Share or keep (W19-B, done queue 102): shared. The builder lives in the runtime next to `toolManifestFromDesign`.
 * Pure: no node:* and no DOM imports.
 */
import { declaredToolDefinition as declaredToolDefinitionOf, declaredToolNames, toolDefinitionFromDesign, type DeclaredToolData, type ToolDefinition } from '@buildaharness/runtime'
import chatToolsDesign from './chat-tools.design.json'

export { toolDefinitionFromDesign }
export type { DeclaredToolData }

const TOOLS = chatToolsDesign.tools as Record<string, DeclaredToolData>

/** The names of the chat tools whose words the design carries. */
export const DECLARED_TOOL_NAMES: readonly string[] = declaredToolNames(TOOLS)

/** The definition of one chat tool, from the design. */
export function declaredToolDefinition(name: string): ToolDefinition {
  if (!TOOLS[name]) throw new Error(`"${name}" is not one of the chat tools of chat-tools.design.json.`)
  return declaredToolDefinitionOf(TOOLS, name)
}
