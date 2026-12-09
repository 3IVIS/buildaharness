// The article operations that compute something from the loaded article: the functions the design's `app_modules` entry names and its `record_ops`
// use (packages/aielia/design/write-ops.app.json, generated into _article-ops-generated.ts). Each is a factory of the context (the clock) that gives
// the operation, and each operation is generic in the record (`B extends ArticleBundle`, everything it does not change is kept), as the generated
// table needs. Loading, saving and the result are the shared `article_ops` part's.
import { acceptHeldText, appendBlock, checkedChange, claimsAfterDetach, editProposal, editTextItem, gives, hasSupportLink, withSupportLink, nextNumberedId, relabelSnapshot, saves, stageRestore as stageRestoreOf, updateById, withoutFoundSources, type OpOutcome, type StagedRestore } from '@buildaharness/runtime'
import type { RecordOpsContext } from './_article-ops-generated.js'
import { addCommentOnText } from './article-comments.js'
import { addDrawnLink, type DependencyKind } from './article-dependencies.js'
import type { ArticleBundle } from './article-folder.js'
import { compareVersions, summarizeChange, addSnapshot, type ChangeSummary, type VersionComparison } from './article-history.js'
import { addIdea, editIdea, setIdeaState } from './article-ideas.js'
import type { ArticleMeta, Brief, Claim, Idea, Link, Source } from './article-model.js'
import { confirmLink, createSnapshot, removeLink, setSectionReview, type Snapshot } from './article-rules.js'
import { attachSourceToText, type TextRange } from './article-source-links.js'
import { acceptNewPassage, createSource, parseRepoFileLink, type LineRange } from './article-sources.js'
import { setBrief } from './article-style.js'
import { rejectSuggestion } from './article-suggestions.js'
import { sourcesForClaim } from './article-support.js'

export type { DependencyKind, TextRange, Brief, LineRange }

type Reason = { ok: boolean; reason?: string }
type Failed = { ok: false; reason: string }
const OK: Reason = { ok: true }
const SUPPORT_STATUSES = { none: 'none', attached: 'attached' } as const
const clock = (c: RecordOpsContext): (() => string) => c.now ?? ((): string => new Date().toISOString())
const withMeta = <B extends ArticleBundle>(b: B, meta: ArticleMeta): B => ({ ...b, meta })
const nextLinkId = (links: readonly { id: string }[]): string => nextNumberedId(links.map((l) => l.id), (n) => `lk${n}`, links.length + 1)
const MISSING_COMMENT = (id: string): string => `No comment ${id}.`

/** Only the writer clears a section's needs-review (or sets it held / clean). */
export const setReviewOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, sectionId: string, state: 'clean' | 'held' | 'needs_review'): OpOutcome<B, Reason> =>
  checkedChange(b, ['meta'], setSectionReview(b.meta, sectionId, state, undefined, 'writer', clock(c)()))

/** The writer draws a link by hand. */
export const addDependencyOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, from: string, to: string, kind: DependencyKind): OpOutcome<B, Failed | { ok: true }> =>
  checkedChange(b, ['meta'], addDrawnLink(b.meta, from, to, kind, clock(c)()))

/** Only the writer confirms a proposed link, or removes any link. */
export const confirmDependencyOp = <B extends ArticleBundle>(b: B, linkId: string): OpOutcome<B, Reason> => checkedChange(b, ['meta'], confirmLink(b.meta, linkId, 'writer'))
export const removeDependencyOp = <B extends ArticleBundle>(b: B, linkId: string): OpOutcome<B, Reason> => checkedChange(b, ['meta'], removeLink(b.meta, linkId, 'writer'))

/** Attaches a stored source to the text in a range (a phrase, a sentence or what is selected), creating a claim for that text if there is none. */
export const attachSourceToTextOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, range: TextRange, sourceId: string): OpOutcome<B, Failed | { ok: true; claimIds: string[]; createdClaim: boolean }> =>
  checkedChange(b, ['meta'], attachSourceToText(b.meta, b.markdown, range, sourceId, clock(c)()), { result: (r) => ({ ok: true, claimIds: r.claimIds, createdClaim: r.createdClaim }) as const })

/** The writer removes a source from a claim (the link only; the stored source stays). Proposals and drawn links alike. */
export const detachSourceOp = <B extends ArticleBundle>(b: B, claimId: string, sourceId: string): OpOutcome<B, Reason> => {
  const link = b.meta.links.find((l) => l.kind === 'supported_by' && l.from.id === claimId && l.to.id === sourceId)
  if (!link) return gives({ ok: false, reason: 'That source is not attached to that claim.' } as Reason)
  const r = removeLink(b.meta, link.id, 'writer')
  if (!r.ok) return gives(r as Reason)
  return saves(withMeta(b, { ...r.meta, claims: claimsAfterDetach(r.meta.claims, r.meta.links, 'supported_by', claimId, SUPPORT_STATUSES) }), OK)
}

export const addIdeaOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, input: { text: string; origin?: Idea['origin']; model?: string; sectionId?: string }): OpOutcome<B, Failed | { ok: true; idea: Idea }> =>
  checkedChange(b, ['meta'], addIdea(b.meta, { ...input, origin: input.origin ?? 'writer' }, clock(c)()), { result: (r) => ({ ok: true, idea: r.idea }) as const })

export const updateIdeaOp = <B extends ArticleBundle>(b: B, ideaId: string, patch: { text?: string; sectionId?: string | null; state?: Idea['state'] }): OpOutcome<B, Reason> => {
  let meta = b.meta
  if (patch.text !== undefined || patch.sectionId !== undefined) {
    const r = editIdea(meta, ideaId, { text: patch.text, sectionId: patch.sectionId })
    if (!r.ok) return gives(r as Reason)
    meta = r.meta
  }
  if (patch.state) {
    const r = setIdeaState(meta, ideaId, patch.state)
    if (!r.ok) return gives(r as Reason)
    meta = r.meta
  }
  return saves(withMeta(b, meta), OK)
}

/** Adds a line to the end of the scratchpad (a chat answer worth keeping). */
export const appendToScratchpadOp = <B extends ArticleBundle>(b: B, text: string): OpOutcome<B, undefined> => (!text.trim() ? gives(undefined) : saves(withMeta(b, { ...b.meta, scratchpad: appendBlock(b.meta.scratchpad, text) }), undefined))

export const setBriefOp = <B extends ArticleBundle>(b: B, brief: Brief): OpOutcome<B, undefined> => saves(withMeta(b, setBrief(b.meta, brief)), undefined)

export const addCommentOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, range: TextRange, text: string): OpOutcome<B, Failed | { ok: true }> =>
  checkedChange(b, ['meta'], addCommentOnText(b.meta, b.markdown, range, text, clock(c)()))

export const editCommentOp = <B extends ArticleBundle>(b: B, commentId: string, patch: { text?: string; decision?: string }): OpOutcome<B, Reason> =>
  checkedChange(b, ['meta', 'comments'], editTextItem(b.meta.comments, commentId, patch, { required: 'text', optional: 'decision', missingReason: MISSING_COMMENT(commentId), emptyReason: 'A comment needs some text.' }), { value: (r) => r.items })

export const editCorrectionOp = <B extends ArticleBundle>(b: B, correctionId: string, patch: { note?: string; supersedes?: string }): OpOutcome<B, Reason> =>
  checkedChange(b, ['meta', 'corrections'], editTextItem(b.meta.corrections, correctionId, patch, { required: 'note', optional: 'supersedes', missingReason: `No correction ${correctionId}.`, emptyReason: 'A correction needs some text.' }), { value: (r) => r.items })

/** Editing a source's passage replaces it as the writer's own new text, so checks made against the old passage stop counting until they are run again. */
export const editSourceOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, sourceId: string, patch: { address?: string; note?: string; passage?: string }): OpOutcome<B, Reason> => {
  const src = b.meta.sources.find((x) => x.id === sourceId)
  if (!src) return gives({ ok: false, reason: `No source ${sourceId}.` } as Reason)
  let next = { ...src }
  if (patch.address !== undefined) next.address = patch.address.trim() || undefined
  if (patch.note !== undefined) next.note = patch.note.trim() || undefined
  if (patch.passage !== undefined && patch.passage !== src.passage) next = { ...acceptNewPassage(next, patch.passage, clock(c)()), fetchedPassage: undefined }
  return saves(withMeta(b, { ...b.meta, sources: updateById(b.meta.sources, sourceId, () => next) }), OK)
}

/** Renames a saved version. A published version is frozen, label included. */
export const renameVersionOp = <B extends ArticleBundle>(b: B, index: number, label: string): OpOutcome<B, Reason> => {
  const snap = b.snapshots[index]
  if (!snap) return gives({ ok: false, reason: `No version ${index}.` } as Reason)
  if (snap.kind === 'published') return gives({ ok: false, reason: 'A published version is frozen.' } as Reason)
  const relabelled = relabelSnapshot(b.snapshots, index, label)
  if (!relabelled.ok) return gives({ ok: false, reason: relabelled.reason } as Reason)
  return saves({ ...b, snapshots: relabelled.list }, OK)
}

/** The writer changes the replacement text of a waiting suggestion before accepting it. */
export const editSuggestionOp = <B extends ArticleBundle>(b: B, suggestionId: string, replacement: string): OpOutcome<B, Reason> => {
  const r = editProposal(b.meta.suggestions, suggestionId, replacement, { unknown: (i) => `No suggestion ${i}.`, notPending: (i, st) => `Suggestion ${i} is ${st}, not pending.` })
  return checkedChange(b, ['meta', 'suggestions'], r.ok ? r : { ok: false, reason: r.reason }, { value: (ok) => ok.list })
}

export const rejectSuggestionByIdOp = <B extends ArticleBundle>(b: B, suggestionId: string): OpOutcome<B, Reason> => {
  const r = rejectSuggestion(b.meta, suggestionId)
  return checkedChange(b, ['meta'], r.ok ? r : { ok: false, reason: r.reason })
}

/** The writer ties a claim to a source: a hand-drawn supported_by link, which the assistant can never remove. */
export const attachSourceOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, claimId: string, sourceId: string): OpOutcome<B, undefined> => {
  if (!b.meta.claims.some((x) => x.id === claimId)) throw new Error(`No claim ${claimId}.`)
  if (!b.meta.sources.some((s) => s.id === sourceId)) throw new Error(`No source ${sourceId}.`)
  if (hasSupportLink(b.meta.links, 'supported_by', claimId, sourceId)) return gives(undefined)
  const link: Link = { id: nextLinkId(b.meta.links), from: { type: 'claim', id: claimId }, to: { type: 'source', id: sourceId }, kind: 'supported_by', origin: 'drawn', at: clock(c)() }
  return saves(withMeta(b, { ...b.meta, ...withSupportLink(b.meta, claimId, link, SUPPORT_STATUSES) }), undefined)
}

/** The writer takes the new text a re-read found: it becomes the stored passage, so checks made on the old text stop counting until run again. */
export const acceptSourceChangeOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, sourceId: string): OpOutcome<B, Reason> => {
  const accepted = acceptHeldText(b.meta.sources.find((x) => x.id === sourceId), clock(c)())
  if (!accepted.ok) return gives({ ok: false, reason: 'There is no new text waiting.' } as Reason)
  return saves(withMeta(b, { ...b.meta, sources: updateById(b.meta.sources, sourceId, () => accepted.source) }), OK)
}

/** Every version, newest first, each with what changed since the version before it (the oldest has nothing to compare with). */
export const historyOp = <B extends ArticleBundle>(b: B): OpOutcome<B, { index: number; kind: Snapshot['kind']; label?: string; at: string; readiness: Snapshot['readiness']; change: ChangeSummary }[]> =>
  gives(
    b.snapshots
      .map((s, index) => ({
        index,
        kind: s.kind,
        label: s.label,
        at: s.at,
        readiness: s.readiness,
        change: summarizeChange(index === 0 ? undefined : { markdown: b.snapshots[index - 1]!.markdown, meta: b.snapshots[index - 1]!.meta }, { markdown: s.markdown, meta: s.meta }),
      }))
      .reverse(),
  )

/** What the working article has changed since the latest saved version; undefined when nothing was saved yet. */
export const changeSinceLastVersionOp = <B extends ArticleBundle>(b: B): OpOutcome<B, ChangeSummary | undefined> => {
  const last = b.snapshots[b.snapshots.length - 1]
  return gives(last ? summarizeChange({ markdown: last.markdown, meta: last.meta }, { markdown: b.markdown, meta: b.meta }) : undefined)
}

/** What changed between a stored version and the article now (text, claim status, sources, readiness). */
export const compareWithCurrentOp = <B extends ArticleBundle>(b: B, index: number): OpOutcome<B, VersionComparison> => {
  const snap = b.snapshots[index]
  if (!snap) throw new Error(`No version ${index}.`)
  return gives(compareVersions({ markdown: snap.markdown, meta: snap.meta }, { markdown: b.markdown, meta: b.meta }))
}

/** What an approval of restoring a version shows and signs (the version, and a fingerprint bound to it and to the present text). */
export const stageRestoreOp = async <B extends ArticleBundle>(b: B, index: number): Promise<OpOutcome<B, StagedRestore>> => {
  const r = await stageRestoreOf(b.snapshots, index, b.markdown)
  if (!r.ok) throw new Error(r.reason)
  return gives(r.staged as StagedRestore)
}

export const addSourceOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, input: { kind: Source['kind']; address?: string; passage?: string; note?: string; lines?: LineRange }): OpOutcome<B, string> => {
  const sourceId = nextNumberedId(b.meta.sources.map((s) => s.id), (n) => `src${n}`, b.meta.sources.length + 1)
  const repo = input.address ? parseRepoFileLink(input.address) : undefined
  // A link to a repository file is a code source; the lines of its #L10-L20 fragment are the lines kept.
  const kind = repo && input.kind === 'web' ? 'code' : input.kind
  const source = createSource({ id: sourceId, ...input, kind, lines: input.lines ?? repo?.lines, now: clock(c)() })
  return saves(withMeta(b, { ...b.meta, sources: [...b.meta.sources, source] }), source.id)
}

/** A page found by search is tied to the claim by a proposed link, which the writer can confirm or dismiss like any other proposal. */
export const attachProposedOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, claimId: string, sourceId: string, title: string): OpOutcome<B, undefined> => {
  const link: Link = { id: nextLinkId(b.meta.links), from: { type: 'claim', id: claimId }, to: { type: 'source', id: sourceId }, kind: 'supported_by', origin: 'proposed', reason: `Found by a search${title ? `: ${title.slice(0, 120)}` : ''}`, at: clock(c)() }
  return saves(withMeta(b, { ...b.meta, ...withSupportLink(b.meta, claimId, link, SUPPORT_STATUSES) }), undefined)
}

/** Removes sources this run added and the links to them; a claim left with none goes back to having no source. */
export const dropFoundSourcesOp = <B extends ArticleBundle>(b: B, claimId: string, sourceIds: string[]): OpOutcome<B, undefined> => {
  const next = withoutFoundSources(b.meta, claimId, sourceIds, 'source', (rest) => sourcesForClaim({ ...b.meta, ...rest }, claimId).length, { sourceStatus: 'none', check: undefined } as Partial<Claim>)
  return saves(withMeta(b, { ...b.meta, ...next }), undefined)
}

/** Saves the article as it is now as a named version the writer can come back to. */
export const saveVersionOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, label?: string): OpOutcome<B, undefined> =>
  saves({ ...b, snapshots: addSnapshot(b.snapshots, createSnapshot('checkpoint', b.markdown, b.meta, clock(c)(), label?.trim() || 'Saved by you')) }, undefined)

/** A dated, frozen snapshot (D4). Publishing is always allowed (D3); the snapshot records the readiness counts at that moment. */
export const publishOp = (c: RecordOpsContext) => <B extends ArticleBundle>(b: B, label?: string): OpOutcome<B, B> => {
  const next: B = { ...b, meta: { ...b.meta, status: 'published' }, snapshots: [...b.snapshots, createSnapshot('published', b.markdown, b.meta, clock(c)(), label)] }
  return saves(next, next)
}
