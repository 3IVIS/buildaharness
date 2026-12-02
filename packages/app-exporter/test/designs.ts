// The designs the tests export: the document app's, and the generator's second example.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packages = join(dirname(fileURLToPath(import.meta.url)), '../..')

export const DOC_TRIAGE_PATH = join(packages, 'doc-triage-reference/design/doc-triage.app.json')
export const NOTES_PATH = join(packages, 'app-generator/examples/notes/design/note-check.app.json')
export const DOC_TRIAGE_CASES = join(packages, 'doc-triage-reference/cases')

export const read = (path: string): any => JSON.parse(readFileSync(path, 'utf8'))
export const docTriage = (): any => read(DOC_TRIAGE_PATH)
export const notes = (): any => read(NOTES_PATH)
export const caseFiles = (): string[] => readdirSync(DOC_TRIAGE_CASES).filter((f) => f.endsWith('.json')).sort()
export const caseText = (name: string): string => readFileSync(join(DOC_TRIAGE_CASES, name), 'utf8')
