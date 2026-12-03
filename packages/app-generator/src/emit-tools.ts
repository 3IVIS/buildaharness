// What a design's `tools` become: src/tools.ts, the manifest the tool gate and the harness read (each tool's effect and harness class), which
// tools are held for approval and by which decision, which answers are outside content, and which tools need a feature. Data only: nothing
// here runs a tool. Nothing is written for a design that has none.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { toolManifestFromDesign } from '@buildaharness/runtime'
import { Lines, importsUsed, prop, str, type ImportCandidate } from './text.js'

const RUNTIME = '@buildaharness/runtime'

/** The manifest of a design's tools, as the tool gate reads it. */
export const designToolManifest = (d: Pick<AppDesign, 'tools'>) => toolManifestFromDesign(d.tools ?? {})

export function toolsFile(d: Pick<AppDesign, 'tools'>, header: string): string {
  const tools = d.tools ?? {}
  const manifest = designToolManifest(d)
  const code = new Lines()
  code.push("/** The tools and what each does to the world: `effect` is what the tool gate decides on, `effectClass` is the harness's view. */")
  code.block('export const TOOL_MANIFEST = {', () => {
    for (const [name, t] of Object.entries(manifest)) code.push(`${prop(name)}: { effect: ${str(t.effect)}, effectClass: ${str(t.effectClass)} },`)
  }, "} as const satisfies Record<string, { effect: ToolEffect; effectClass: 'read' | 'write' | 'execute' | 'network' }>")
  code.blank()
  code.push('export type ToolName = keyof typeof TOOL_MANIFEST', '')
  const entries = (pick: (t: (typeof tools)[string]) => string | undefined): [string, string][] =>
    Object.entries(tools).flatMap(([name, t]) => {
      const v = pick(t)
      return v === undefined ? [] : [[name, v] as [string, string]]
    })
  const record = (title: string, constant: string, rows: [string, string][]): void => {
    code.push(title)
    code.block(`export const ${constant}: Readonly<Partial<Record<ToolName, string>>> = {`, () => rows.forEach(([n, v]) => code.push(`${prop(n)}: ${str(v)},`)), '}')
    code.blank()
  }
  record('/** The decision that holds a tool\'s call until a person approves it. */', 'TOOL_STAGES', entries((t) => t.stage?.decision ?? t.stage?.app))
  record('/** The feature a tool needs; it does not exist while that feature is off. */', 'TOOL_ENABLED_BY', entries((t) => t.enabled_by))
  code.push('/** Tools whose answer is outside content: wrapped, and never taken as instructions. */')
  code.push(`export const UNTRUSTED_OUTPUT_TOOLS: readonly ToolName[] = [${entries((t) => (t.output === 'untrusted' ? 'x' : undefined)).map(([n]) => str(n)).join(', ')}]`)
  const candidates: ImportCandidate[] = [{ module: RUNTIME, name: 'ToolEffect', type: true }]
  const imports = importsUsed(code.toString(), candidates).render()
  return `${header}\n\n${imports}\n\n${code.toString()}\n`
}
