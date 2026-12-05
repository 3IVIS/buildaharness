// The designs the tests export: the document app's, and the generator's second example.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import { exportDesign as exportWith, loadPartCatalogue } from '../src/index.js'
import type { ExportOptions } from '../src/index.js'

const packages = join(dirname(fileURLToPath(import.meta.url)), '../..')

export const DOC_TRIAGE_PATH = join(packages, 'doc-triage-reference/design/doc-triage.app.json')
export const NOTES_PATH = join(packages, 'app-generator/examples/notes/design/note-check.app.json')
export const DOC_TRIAGE_CASES = join(packages, 'doc-triage-reference/cases')

export const read = (path: string): any => JSON.parse(readFileSync(path, 'utf8'))
export const docTriage = (): any => read(DOC_TRIAGE_PATH)
export const notes = (): any => read(NOTES_PATH)
export const caseFiles = (): string[] => readdirSync(DOC_TRIAGE_CASES).filter((f) => f.endsWith('.json')).sort()
export const caseText = (name: string): string => readFileSync(join(DOC_TRIAGE_CASES, name), 'utf8')

/**
 * The shipped part descriptions with every part claimed `partial` in every framework: for the tests of what an export lowers and writes,
 * which run the document app (parts.file_move has no case in any framework) and Microsoft Agent Framework (no case yet). What the
 * exporter refuses for support is tested with the shipped descriptions, in refusals.test.ts.
 */
export const lowering = (): PartCatalogue => {
  const c = loadPartCatalogue()
  return { ...c, parts: c.parts.map((p) => ({ ...p, support: { langgraph: 'partial', crewai: 'partial', mastra: 'partial', microsoft_agent_framework: 'partial' } })) }
}
/** `exportDesign` against the `lowering` descriptions unless the test passes its own. */
export const exportDesign = (raw: unknown, options: ExportOptions): ReturnType<typeof exportWith> => exportWith(raw, { catalogue: lowering(), ...options })
