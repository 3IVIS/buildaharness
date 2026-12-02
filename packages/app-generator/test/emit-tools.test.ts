// @vitest-environment node
// The design's `tools` section: the manifest generated from a design that describes Chat's tools equals the table Chat's tool policy
// uses; the refusals; and a design without tools comes out as before.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DesignToolsSchema } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateProject } from '../src/index.js'
import { designToolManifest, toolsFile } from '../src/emit-tools.js'
import { documentCases, documentDesign } from './designs.js'
import { REPO } from './support.js'

const chat = (): { tools: Record<string, any> } => JSON.parse(readFileSync(join(REPO, 'packages/aielia/src/chat-tools.design.json'), 'utf8'))

describe('tools in a design', () => {
  it('Chat\'s tool description is a valid `tools` section', () => {
    expect(DesignToolsSchema.safeParse(chat().tools).success).toBe(true)
  })

  it('writes the manifest as data, equal to what the policy reads', () => {
    const tools = chat().tools
    const text = toolsFile({ tools }, '// header')
    expect(text).toContain("web_search: { effect: 'read', effectClass: 'network' }")
    expect(text).toContain("run_shell_command: { effect: 'outward', effectClass: 'execute' }")
    expect(text).toContain("run_shell_command: 'shell'")
    expect(text).toContain("recall_memory: 'recall_tool'")
    expect(text).toContain("UNTRUSTED_OUTPUT_TOOLS: readonly ToolName[] = ['web_search', 'fetch_url']")
    expect(Object.keys(designToolManifest({ tools }))).toEqual(Object.keys(tools))
  })

  it('a design with tools gets src/tools.ts, one without does not', () => {
    const d = documentDesign()
    expect(generateProject(d, { cases: documentCases() }).some((f) => f.path === 'src/tools.ts')).toBe(false)
    d.tools = { read_note: { effect: 'read', harness_class: 'read' }, move_notes: { effect: 'outward', harness_class: 'write', stage: { decision: 'move' } } }
    const files = generateProject(d, { cases: documentCases() })
    expect(files.find((f) => f.path === 'src/tools.ts')!.content).toContain("move_notes: { effect: 'outward', effectClass: 'write' }")
  })

  it('refuses an outward tool with no approval, a decision that is not there, and a feature that is not there', () => {
    const d = documentDesign()
    d.tools = { a: { effect: 'outward', harness_class: 'write' }, b: { effect: 'local', harness_class: 'write', stage: { decision: 'nope' } }, c: { effect: 'read', harness_class: 'read', enabled_by: 'ghost' } }
    let message = ''
    try {
      generateProject(d, { cases: documentCases() })
    } catch (e) {
      expect(e).toBeInstanceOf(GeneratorError)
      message = (e as Error).message
    }
    expect(message).toMatch(/tools\.a: is outward/)
    expect(message).toMatch(/tools\.b\.stage\.decision: "nope"/)
    expect(message).toMatch(/tools\.c\.enabled_by: "ghost"/)
  })
})
