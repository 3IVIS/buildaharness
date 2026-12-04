/**
 * What the model is told about a tool (name, what it does, what it takes), built from the `tools` section of `chat-tools.design.json`: the
 * same data shape a design's `tools` has, and the same rule the generated `src/loops.ts` follows (`input` is the schema offered to the model,
 * no `input` means no arguments, `strict_input: false` leaves `additionalProperties: false` out). The data is one file, with each tool's gate
 * class next to its words; this module only builds the `ToolDefinition`. Pure: no node:* and no DOM imports.
 *
 * Share or keep (W19-B): kept in the app for now. The function needs no knowledge of Aielia's data or screens and is mechanical, so it belongs
 * next to `toolManifestFromDesign` in the runtime's `tool_control_plane` part; the runtime files are another owner's in this wave.
 */
import type { ToolDefinition } from '@buildaharness/runtime'
import chatToolsDesign from './chat-tools.design.json'

/** The fields of a design tool that the model's definition is made from. */
export interface DeclaredToolData {
  description?: string
  input?: { type: 'object'; properties: Record<string, unknown>; required?: readonly string[] }
  strict_input?: boolean
}

/** The definition the model is offered for a tool of the design. Throws for a tool with no `description`: a model must be told what a tool does. */
export function toolDefinitionFromDesign(name: string, tool: DeclaredToolData): ToolDefinition {
  if (!tool.description) throw new Error(`The tool "${name}" has no description in the design, so the model cannot be told what it does.`)
  const input = tool.input
  const input_schema = input
    ? { type: 'object' as const, properties: input.properties, ...(input.required?.length ? { required: [...input.required] } : {}), ...(tool.strict_input === false ? {} : { additionalProperties: false }) }
    : { type: 'object' as const, properties: {} }
  return { name, description: tool.description, input_schema } as ToolDefinition
}

const TOOLS = chatToolsDesign.tools as Record<string, DeclaredToolData>

/** The names of the chat tools whose words the design carries. */
export const DECLARED_TOOL_NAMES: readonly string[] = Object.entries(TOOLS).filter(([, t]) => t.description).map(([name]) => name)

/** The definition of one chat tool, from the design. */
export function declaredToolDefinition(name: string): ToolDefinition {
  const tool = TOOLS[name]
  if (!tool) throw new Error(`"${name}" is not one of the chat tools of chat-tools.design.json.`)
  return toolDefinitionFromDesign(name, tool)
}
