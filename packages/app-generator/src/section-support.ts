// Shared by the writers of the sections of a design that are not flows (loops, memory, plans, goals, turn, commands): the file as the
// generator writes it (header, the imports its code really uses, the code), a value as a TypeScript literal, and what a file is.
import { importsUsed, type ImportCandidate } from './text.js'

/** A file of the generated project: its path under the project folder and its text. */
export interface SectionFile {
  path: string
  content: string
  /** Written once as a stub and the person's to change. */
  yours?: true
}

export const RT = '@buildaharness/runtime'
export const KIT = '@buildaharness/runtime/testkit'
export const value = (module: string, name: string): ImportCandidate => ({ module, name })
export const type = (module: string, name: string): ImportCandidate => ({ module, name, type: true })

/** The file: its header, the imports its code really uses, then the code. */
export function assemble(header: string, code: string, candidates: readonly ImportCandidate[]): string {
  const imports = importsUsed(code, candidates).render()
  return `${header}\n\n${imports ? `${imports}\n\n` : ''}${code.replace(/^\n+/, '').replace(/\n+$/, '')}\n`
}

/** JSON is TypeScript: a value from the design written as a literal. */
export const lit = (v: unknown): string => JSON.stringify(v)
