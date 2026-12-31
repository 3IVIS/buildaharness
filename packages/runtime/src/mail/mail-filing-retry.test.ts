import { describe, expect, it } from 'vitest'
import { filingSummary, filingUnreviewedNote, type FilingView } from './mail-filing-suggestions'

const view: FilingView = { windowDays: 365, threads: 50, informative: 10, needAction: 5, undecided: 0, undecidedRows: [], destinations: [], groups: [], failedCalls: 1 }

describe('a filing result says what was left out', () => {
  it('counts the conversations that were not reviewed', () => {
    expect(filingSummary({ ...view, notReviewed: 35 })).toContain('35 of 50 could not be reviewed')
    expect(filingSummary(view)).toContain('Looked at 50 conversation(s)')
    expect(filingUnreviewedNote(view)).toBe('')
  })
})
