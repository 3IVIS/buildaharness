import { describe, expect, it } from 'vitest'
import { approvalChoices, approvalOutcome, initialClarification, plainTurnText, stepClarification, streamedTurnTail, turnFooter, withFreeText, withNote, type ClarificationQuestionLike } from './session-handlers'

const q1: ClarificationQuestionLike = { id: 'a', question: 'Pick one', options: [{ label: 'X' }, { label: 'Y', recommended: true }] }
const q2: ClarificationQuestionLike = { id: 'b', question: 'Pick many', allowMultiple: true, options: [{ label: 'P' }, { label: 'Q' }] }
const q3: ClarificationQuestionLike = { id: 'c', question: 'No free text', allowFreeText: false }

describe('stepClarification', () => {
  it('picks an option, recommended first, and replaces the pick for a single-choice question', () => {
    const s0 = initialClarification([q1, q2])
    const s1 = stepClarification([q1, q2], s0, '1')
    expect(s1.kind).toBe('say')
    if (s1.kind !== 'say') return
    expect(s1.state.drafts.get('a')?.selectedLabels).toEqual(['Y'])
    const s2 = stepClarification([q1, q2], s1.state, 't2')
    expect(s2.kind === 'say' && s2.state.drafts.get('a')?.selectedLabels).toEqual(['X'])
  })
  it('toggles on a multiple-choice question', () => {
    let st = { ...initialClarification([q1, q2]), index: 1 }
    for (const tok of ['1', '2', '1']) {
      const step = stepClarification([q1, q2], st, tok)
      if (step.kind !== 'say') throw new Error('x')
      st = step.state
    }
    expect(st.drafts.get('b')?.selectedLabels).toEqual(['Q'])
  })
  it('moves back and next only with more than one question', () => {
    const one = stepClarification([q1], initialClarification([q1]), 'n')
    expect(one).toMatchObject({ kind: 'say', text: '\nUnrecognized input "n".\n' })
    const two = stepClarification([q1, q2], initialClarification([q1, q2]), 'n')
    expect(two.kind === 'say' && two.state.index).toBe(1)
  })
  it('submits only when every question is answered', () => {
    const qs = [q1, q2]
    const s0 = initialClarification(qs)
    expect(stepClarification(qs, s0, 's')).toMatchObject({ kind: 'say', text: '\nStill need an answer for: Pick one; Pick many\n' })
    let st = s0
    for (const tok of ['1']) { const r = stepClarification(qs, st, tok); if (r.kind === 'say') st = r.state }
    st = { ...st, index: 1 }
    const r2 = stepClarification(qs, st, '2'); if (r2.kind === 'say') st = r2.state
    expect(stepClarification(qs, st, 'submit')).toEqual({
      kind: 'submit',
      answers: [{ questionId: 'a', kind: 'selected', selectedLabels: ['Y'] }, { questionId: 'b', kind: 'selected', selectedLabels: ['Q'] }],
    })
  })
  it('asks for other text unless the question refuses it, and ignores blank text', () => {
    expect(stepClarification([q3], initialClarification([q3]), 'o')).toMatchObject({ kind: 'say', text: '\nThis question does not accept a free-text answer.\n' })
    const st = initialClarification([q1])
    expect(stepClarification([q1], st, 'o').kind).toBe('ask_other')
    expect(withFreeText([q1], st, '  ')).toEqual({ text: '\nEmpty answer ignored.\n', state: st })
    expect(withFreeText([q1], st, ' mine ').state.drafts.get('a')).toEqual({ selectedLabels: [], editText: '', freeText: 'mine' })
  })
  it('adds a note only to a picked option', () => {
    const st0 = initialClarification([q1])
    expect(stepClarification([q1], st0, 'e1')).toMatchObject({ text: '\nSelect option 1 first, then add a note with e1.\n' })
    expect(stepClarification([q1], st0, 'e9')).toMatchObject({ text: '\nNo option 9.\n' })
    const picked = stepClarification([q1], st0, '1')
    if (picked.kind !== 'say') throw new Error('x')
    const ask = stepClarification([q1], picked.state, 'e1')
    expect(ask.kind).toBe('ask_note')
    expect(withNote([q1], picked.state, ' hi ').drafts.get('a')?.editText).toBe('hi')
  })
  it('names input it does not know', () => {
    expect(stepClarification([q1], initialClarification([q1]), 'zz')).toMatchObject({ text: '\nUnrecognized input "zz".\n' })
  })
})

describe('approval answers', () => {
  it('offers "don\'t ask again" only with a scope', () => {
    const all = [{ key: 'y' }, { key: 'a' }, { key: 'n' }]
    expect(approvalChoices(all, true)).toHaveLength(3)
    expect(approvalChoices(all, false).map((o) => o.key)).toEqual(['y', 'n'])
  })
  it('remembering needs a scope to confirm', () => {
    expect(approvalOutcome('y', false)).toEqual({ confirmed: true, remember: false })
    expect(approvalOutcome('a', true)).toEqual({ confirmed: true, remember: true })
    expect(approvalOutcome('a', false)).toEqual({ confirmed: false, remember: true })
    expect(approvalOutcome('n', true)).toEqual({ confirmed: false, remember: false })
  })
})

describe('turn footer', () => {
  it('composes the streamed tail and the plain text', () => {
    const f = turnFooter({ sourcesCount: 2, planCompletionPct: 50, contradictionNotice: 'C', reviewNotice: 'R', auditNotice: 'A', pausedNote: 'P', nextSteps: [1] }, 'HIGH', () => 'NEXT')
    expect(streamedTurnTail(f)).toBe('\n\nP [risk: HIGH] (2 sources — /sources) (plan: 50% — /plan)\n\nC\n\nR\n\nA\n\nNEXT\n\n')
    expect(plainTurnText(f, 'hi')).toBe('\nAielia> [risk: HIGH] hi (2 sources — /sources) (plan: 50% — /plan)\n\nC\n\nR\n\nA\n\nNEXT\n')
  })
  it('is bare for a plain low-risk reply', () => {
    expect(plainTurnText(turnFooter({}, 'LOW', () => ''), 'hi')).toBe('\nAielia> hi\n')
  })
})
