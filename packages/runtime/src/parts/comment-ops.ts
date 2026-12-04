/**
 * Part: the comments, decisions and corrections a person states in chat, kept per article, generic over the app's comment and correction types.
 * A comment is found by its id or by the label the person uses (the latest one wins when several share a label); a decision ends the conflicts
 * its comment was in, on both sides; a conflict is always mutual; an op that cannot be applied is reported and never silently dropped. Also the
 * three-way merge of two writers' changes to the same records (what was read, what is to be saved, what is stored now), so a change made in
 * between is kept. Pure: nothing is mutated; the ids and the stored shapes are the app's.
 */
import { addNewById } from './text-store'

export interface CommentLike {
  id: string
  articleId: string
  label?: string
  text: string
  state: string
  decision?: string
  conflictsWith: string[]
}

export interface CorrectionLike {
  id: string
  articleId: string
}

/** One change a capture step proposes. `ref` is a comment id, or the label of a comment in the same article. */
export type CommentOp =
  | { op: 'add_comment'; label?: string; reviewer?: string; text: string; origin?: string }
  | { op: 'decide'; ref: string; decision: string }
  | { op: 'conflict'; refs: string[] }
  | { op: 'set_state'; ref: string; state: string }
  | { op: 'add_correction'; note: string; supersedes?: string }

export interface CommentOpsRules<C, K> {
  commentId(articleId: string, existing: readonly C[]): string
  correctionId(articleId: string, existing: readonly K[]): string
  /** The state of a new comment. */
  openState: string
  /** The origin of a comment whose op names none. */
  defaultOrigin: string
  makeComment(base: { id: string; articleId: string; label?: string; reviewer?: string; text: string; state: string; conflictsWith: string[]; origin: string; capturedAt: string }): C
  makeCorrection(base: { id: string; articleId: string; note: string; supersedes?: string; capturedAt: string }): K
}

export interface CommentOpsResult<S> {
  state: S
  /** One short line per change that was made. */
  applied: string[]
  /** One short line per op that could not be applied. Never silent. */
  skipped: string[]
}

/** The comment of the article named by id, or by the label the person uses (case and spacing ignored; the latest one wins). */
export function findComment<C extends CommentLike>(comments: readonly C[], articleId: string, ref: string): C | undefined {
  const byId = comments.find((c) => (c.id === ref || c.id === `${ref}@${articleId}`) && c.articleId === articleId)
  if (byId) return byId
  const wanted = ref.trim().toLowerCase()
  return [...comments].reverse().find((c) => c.articleId === articleId && c.label?.trim().toLowerCase() === wanted)
}

/** Applies ops to the records for one article. Pure: returns a new state; the input is untouched. */
export function applyCommentOps<C extends CommentLike, K extends CorrectionLike, S extends { comments: C[]; corrections: K[] }>(state: S, articleId: string, ops: readonly CommentOp[], now: string, rules: CommentOpsRules<C, K>): CommentOpsResult<S> {
  const comments = state.comments.map((c) => ({ ...c, conflictsWith: [...c.conflictsWith] }))
  const corrections = [...state.corrections]
  const applied: string[] = []
  const skipped: string[] = []

  for (const op of ops) {
    if (op.op === 'add_comment') {
      if (!op.text.trim()) {
        skipped.push('comment with no text')
        continue
      }
      const id = rules.commentId(articleId, comments)
      comments.push(rules.makeComment({ id, articleId, label: op.label?.trim() || undefined, reviewer: op.reviewer?.trim() || undefined, text: op.text.trim(), state: rules.openState, conflictsWith: [], origin: op.origin ?? rules.defaultOrigin, capturedAt: now }))
      applied.push(`added comment ${op.label ?? id}`)
    } else if (op.op === 'decide') {
      const c = findComment(comments, articleId, op.ref)
      if (!c || !op.decision.trim()) {
        skipped.push(`decision for unknown comment "${op.ref}"`)
        continue
      }
      c.decision = op.decision.trim()
      // The person's choice ends a conflict this comment was in, on both sides: it is no longer one they have yet to settle.
      for (const other of comments) if (other.id === c.id || other.conflictsWith.includes(c.id)) other.conflictsWith = other.conflictsWith.filter((x) => x !== c.id && other.id !== c.id)
      applied.push(`recorded decision on ${c.label ?? c.id}`)
    } else if (op.op === 'set_state') {
      const c = findComment(comments, articleId, op.ref)
      if (!c) {
        skipped.push(`state change for unknown comment "${op.ref}"`)
        continue
      }
      c.state = op.state
      applied.push(`${c.label ?? c.id} marked ${op.state}`)
    } else if (op.op === 'conflict') {
      const found = op.refs.map((r) => findComment(comments, articleId, r))
      const real = found.filter((c): c is C => c !== undefined)
      if (real.length < 2 || real.length !== found.length) {
        skipped.push(`conflict between ${op.refs.join(', ')} (a comment is unknown)`)
        continue
      }
      for (const a of real) for (const b of real) if (a.id !== b.id && !a.conflictsWith.includes(b.id)) a.conflictsWith.push(b.id)
      applied.push(`marked ${real.map((c) => c.label ?? c.id).join(' and ')} as in conflict`)
    } else if (op.op === 'add_correction') {
      if (!op.note.trim()) {
        skipped.push('correction with no content')
        continue
      }
      corrections.push(rules.makeCorrection({ id: rules.correctionId(articleId, corrections), articleId, note: op.note.trim(), supersedes: op.supersedes?.trim() || undefined, capturedAt: now }))
      applied.push('recorded a correction')
    }
  }
  return { state: { ...state, comments, corrections }, applied, skipped }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export interface MergeRecords<C, K> {
  comments: C[]
  corrections: K[]
}

/**
 * Puts what changed between `base` (what was read) and `next` (what is to be saved) onto `current` (what is stored now), so that a change made
 * to the same article in between is kept. A comment removed in between stays removed; a field neither side touched is left as stored.
 */
export function mergeCommentRecords<C extends CommentLike, K extends CorrectionLike>(
  current: MergeRecords<C, K>,
  base: MergeRecords<C, K>,
  next: MergeRecords<C, K>,
  ids: { commentId(articleId: string, existing: readonly C[]): string; correctionId(articleId: string, existing: readonly K[]): string },
): MergeRecords<C, K> {
  const renamed = new Map<string, string>()
  const comments = addNewById(current.comments, base.comments, next.comments, (item, taken) => ids.commentId(item.articleId, taken), renamed)
  const corrections = addNewById(current.corrections, base.corrections, next.corrections, (item, taken) => ids.correctionId(item.articleId, taken), new Map())
  const to = (id: string): string => renamed.get(id) ?? id
  const added = new Set(next.comments.filter((c) => !base.comments.some((b) => b.id === c.id)).map((c) => to(c.id)))
  return {
    corrections,
    comments: comments.map((stored) => {
      if (added.has(stored.id)) return { ...stored, conflictsWith: stored.conflictsWith.map(to) }
      const was = base.comments.find((c) => c.id === stored.id)
      const mine = next.comments.find((c) => c.id === stored.id)
      if (!was || !mine || same(was, mine)) return stored
      const changed = Object.fromEntries((Object.keys({ ...was, ...mine }) as (keyof C)[]).filter((k) => k !== 'conflictsWith' && !same(was[k], mine[k])).map((k) => [k, mine[k]]))
      const dropped = new Set(was.conflictsWith.filter((x) => !mine.conflictsWith.includes(x)))
      const gained = mine.conflictsWith.filter((x) => !was.conflictsWith.includes(x)).map(to)
      return { ...stored, ...changed, conflictsWith: [...new Set([...stored.conflictsWith.filter((x) => !dropped.has(x)), ...gained])] }
    }),
  }
}
