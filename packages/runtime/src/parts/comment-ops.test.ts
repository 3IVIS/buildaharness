import { describe, expect, it } from 'vitest'
import { applyCommentOps, findComment, mergeCommentRecords, type CommentLike, type CommentOpsRules, type CorrectionLike } from './comment-ops'

type C = CommentLike & { origin: string; capturedAt: string; reviewer?: string }
type K = CorrectionLike & { note: string; supersedes?: string; capturedAt: string }
type S = { comments: C[]; corrections: K[] }

const idFor = (prefix: string) => (articleId: string, existing: readonly { id: string }[]): string => {
  let n = existing.length + 1
  while (existing.some((e) => e.id === `${prefix}${n}@${articleId}`)) n++
  return `${prefix}${n}@${articleId}`
}
const rules: CommentOpsRules<C, K> = { commentId: idFor('c'), correctionId: idFor('x'), openState: 'open', defaultOrigin: 'reviewer', makeComment: (b) => b, makeCorrection: (b) => b }
const comment = (id: string, over: Partial<C> = {}): C => ({ id, articleId: 'a', text: id, state: 'open', conflictsWith: [], origin: 'reviewer', capturedAt: 'T', ...over })
const empty = (): S => ({ comments: [], corrections: [] })

describe('comment ops', () => {
  it('finds a comment by id, by id without the article, or by label with the latest winning', () => {
    const cs = [comment('c1@a', { label: 'C1' }), comment('c2@a', { label: ' c1 ' }), comment('c1@b', { articleId: 'b' })]
    expect(findComment(cs, 'a', 'c1@a')?.id).toBe('c1@a')
    expect(findComment(cs, 'a', 'c1')?.id).toBe('c1@a')
    expect(findComment(cs, 'a', 'C1')?.id).toBe('c2@a')
    expect(findComment(cs, 'b', 'c1')?.id).toBe('c1@b')
    expect(findComment(cs, 'a', 'zz')).toBeUndefined()
  })
  it('adds comments and corrections, reporting empty ones and unknown references', () => {
    const r = applyCommentOps(empty(), 'a', [
      { op: 'add_comment', label: ' G1 ', text: ' fix ', origin: 'writer' }, { op: 'add_comment', text: ' ' }, { op: 'decide', ref: 'nope', decision: 'x' }, { op: 'add_correction', note: ' now 41 ms ', supersedes: ' ' }, { op: 'add_correction', note: '' },
    ], 'T', rules)
    expect(r.applied).toEqual(['added comment  G1 ', 'recorded a correction'])
    expect(r.skipped).toEqual(['comment with no text', 'decision for unknown comment "nope"', 'correction with no content'])
    expect(r.state.comments[0]).toEqual({ id: 'c1@a', articleId: 'a', label: 'G1', reviewer: undefined, text: 'fix', state: 'open', conflictsWith: [], origin: 'writer', capturedAt: 'T' })
    expect(r.state.corrections[0]).toMatchObject({ note: 'now 41 ms', supersedes: undefined })
  })
  it('marks mutual conflicts, and a decision ends them on both sides', () => {
    const start: S = { comments: [comment('c1@a', { label: 'A' }), comment('c2@a', { label: 'B' })], corrections: [] }
    const c = applyCommentOps(start, 'a', [{ op: 'conflict', refs: ['A', 'B'] }, { op: 'conflict', refs: ['A', 'ghost'] }], 'T', rules)
    expect(c.state.comments.map((x) => x.conflictsWith)).toEqual([['c2@a'], ['c1@a']])
    expect(c.skipped).toEqual(['conflict between A, ghost (a comment is unknown)'])
    expect(start.comments[0].conflictsWith).toEqual([])
    const d = applyCommentOps(c.state, 'a', [{ op: 'decide', ref: 'A', decision: ' go ' }, { op: 'set_state', ref: 'B', state: 'dismissed' }], 'T', rules)
    expect(d.state.comments.map((x) => x.conflictsWith)).toEqual([[], []])
    expect(d.state.comments[0].decision).toBe('go')
    expect(d.state.comments[1].state).toBe('dismissed')
  })
  it('keeps a change made in between, renaming an id that was taken and removing none', () => {
    const base: S = { comments: [comment('c1@a')], corrections: [] }
    const current: S = { comments: [comment('c1@a', { decision: 'theirs' }), comment('c2@a')], corrections: [] }
    const next: S = { comments: [comment('c1@a', { text: 'mine' }), comment('c2@a', { conflictsWith: ['c1@a'] })], corrections: [] }
    const out = mergeCommentRecords(current, base, next, rules)
    expect(out.comments.map((c) => c.id)).toEqual(['c1@a', 'c2@a', 'c5@a'])
    expect(out.comments[0]).toMatchObject({ text: 'mine', decision: 'theirs' })
    expect(out.comments[2].conflictsWith).toEqual(['c1@a'])
  })
})
