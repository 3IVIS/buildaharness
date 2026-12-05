import { describe, expect, it } from 'vitest'
import { judgeRisk, judgeRiskByPatterns, RISK_NOT_JUDGED, splitSentences, type RiskPatternTables } from './pattern-risk-judge'

const tables: RiskPatternTables = {
  highRiskPatterns: [{ pattern: /\bdelete\b/i, reason: 'deletes data' }],
  mediumRiskPatterns: [{ pattern: /\bsearch\b/i, reason: 'reads the web' }],
  reminderPattern: { pattern: /\bremind me\b/i, reason: 'sets a reminder' },
  reminderRecallQuestion: [/\bwhat reminders\b/i],
  bulkReminderReason: 'sets several reminders',
  pastTenseQuestion: [/\bdid you delete\b/i],
  firstPersonPastNarrative: [/\bi deleted\b/i],
  reportedThirdPartySpeech: [/\bhe said\b/i],
  riskClauseBoundary: [/;/],
}
const run = (m: string, enumerated = false) => judgeRiskByPatterns(m, tables, () => enumerated)

describe('judgeRisk', () => {
  it('rates high, medium and low', () => {
    expect(run('delete my files')).toMatchObject({ riskLevel: 'HIGH', requiresApproval: true, reason: 'Request deletes data.' })
    expect(run('search for cats')).toMatchObject({ riskLevel: 'MEDIUM', requiresApproval: false })
    expect(run('hello')).toMatchObject({ riskLevel: 'LOW' })
  })
  it('exempts past questions, narrative and reported speech', () => {
    expect(run('did you delete it')).toMatchObject({ riskLevel: 'LOW' })
    expect(run('I deleted it; he said delete')).toMatchObject({ riskLevel: 'LOW' })
  })
  it('keeps a reminder a reminder unless another clause is high risk', () => {
    expect(run('remind me at 5')).toMatchObject({ riskLevel: 'MEDIUM', requiresApproval: false, reason: 'Request sets a reminder.' })
    expect(run('remind me at 5. Also delete all')).toMatchObject({ riskLevel: 'HIGH' })
    expect(run('remind me to delete the milk')).toMatchObject({ riskLevel: 'MEDIUM' })
    expect(run('remind me at 5', true)).toMatchObject({ requiresApproval: true, reason: 'Request sets several reminders.' })
    expect(run('what reminders do I have, remind me')).toMatchObject({ riskLevel: 'LOW' })
  })
  it('answers conservatively when switched off', () => {
    expect(judgeRisk('hi', tables, { active: () => false, looksEnumerated: () => false })).toEqual(RISK_NOT_JUDGED)
    expect(judgeRisk('hi', tables, { active: () => true, looksEnumerated: () => false }).riskLevel).toBe('LOW')
  })
  it('splits sentences on punctuation and newlines', () => {
    expect(splitSentences('a. b!\nc？ ')).toEqual(['a', ' b', 'c'])
  })
})
