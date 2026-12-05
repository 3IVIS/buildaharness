import { describe, expect, it } from 'vitest'
import { revisionNoteFor, strategyHintFor } from './steering-notes'

const RULE = { alwaysSeverity: 'HIGH', mediumSeverity: 'MEDIUM', mediumLens: 'implementer' }

describe('steering notes', () => {
  it('looks a strategy up and falls back', () => {
    expect(strategyHintFor({ A: 'a' }, 'f', 'A')).toBe('a')
    expect(strategyHintFor({ A: 'a' }, 'f', 'B')).toBe('f')
  })
  it('acts on HIGH from any lens and MEDIUM only from the one lens', () => {
    expect(revisionNoteFor({ severity: 'HIGH', lens: 'adversarial', summary: 's' }, '[r] ', RULE)).toBe('[r] s')
    expect(revisionNoteFor({ severity: 'MEDIUM', lens: 'implementer', summary: 's' }, '[r] ', RULE)).toBe('[r] s')
    expect(revisionNoteFor({ severity: 'MEDIUM', lens: 'reviewer', summary: 's' }, '[r] ', RULE)).toBeNull()
    expect(revisionNoteFor({ severity: 'LOW', lens: 'implementer', summary: 's' }, '[r] ', RULE)).toBeNull()
  })
})
