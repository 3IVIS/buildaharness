// @vitest-environment node
// The identity section may carry a homepage and the names an app used before (`legacy`); without them the file is as it was.
import { describe, expect, it } from 'vitest'
import { generateProject } from '../src/index.js'
import { documentCases, documentDesign } from './designs.js'

const identityOf = (identity: Record<string, unknown>): string => {
  const design = { ...(documentDesign() as Record<string, unknown>), identity }
  return generateProject(design, { cases: documentCases() }).find((f) => f.path === 'src/identity.ts')!.content
}
const base = { id: 'doc-triage', name: 'Doc triage', version: '0.1.0', envPrefix: 'DOCTRIAGE' }

describe('identity homepage and legacy', () => {
  it('writes nothing new when the keys are absent', () => {
    expect(identityOf(base)).toContain("export const IDENTITY: AppIdentity = { id: 'doc-triage', name: 'Doc triage', version: '0.1.0', envPrefix: 'DOCTRIAGE' }")
  })
  it('writes homepage and legacy as given', () => {
    const text = identityOf({ id: 'aielia', name: 'Aielia', version: '0.3.14', envPrefix: 'DOCTRIAGE', homepage: 'https://myaielia.com', legacy: { dataDirName: 'personal-assistant', storageNamespace: 'personal-assistant' } })
    expect(text).toContain("export const IDENTITY: AppIdentity = { id: 'aielia', name: 'Aielia', version: '0.3.14', envPrefix: 'DOCTRIAGE', homepage: 'https://myaielia.com', legacy: { dataDirName: 'personal-assistant', storageNamespace: 'personal-assistant' } }")
  })
  it('refuses a legacy key it does not know', () => {
    expect(() => identityOf({ ...base, legacy: { other: 'x' } })).toThrow()
  })
})
