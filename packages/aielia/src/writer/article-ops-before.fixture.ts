// The get-compute-save article operations as they were written by hand in article-service.ts before they became functions of an app module
// (copied from the commit before the switch; do not tidy). The differential test runs them against the generated table on the same cases.
import type { ArticleServiceOptions as ArticleServiceOptionsLike, ArticleStore as ArticleStoreLike } from './article-service.js'
import { type ArticleBundle } from './article-folder.js'
import { type ArticleMeta, type Claim, type Idea, type Link, type Source } from './article-model.js'
import { addCommentOnText } from './article-comments.js'
import { applyProfile, setBrief, loadProfiles } from './article-style.js'
import type { Brief } from './article-model.js'
import { addIdea, editIdea, setIdeaState, suggestIdeas } from './article-ideas.js'
import { attachSourceToText, proposeSourceLinks, type TextRange } from './article-source-links.js'
import { addDrawnLink, type DependencyKind } from './article-dependencies.js'
import { relabelSnapshot, restoreApproved, restoreVersion, stageRestore as stageRestoreOf, type StagedRestore } from '@buildaharness/runtime'
import { addSnapshot, writeRetention, compareVersions, summarizeChange, type ChangeSummary, type VersionComparison } from './article-history.js'
import { confirmLink, createSnapshot, removeLink, restoreSnapshot, setSectionReview, type Snapshot } from './article-rules.js'
import { appendBlock, nextNumberedId, editProposal, acceptHeldText, updateById, editTextItem, hasSupportLink, withSupportLink, claimsAfterDetach, withoutFoundSources, saves, gives } from '@buildaharness/runtime'
import { acceptNewPassage, createSource, parseRepoFileLink, type LineRange } from './article-sources.js'
import { rejectSuggestion } from './article-suggestions.js'
import { checkClaimSupport, sourcesForClaim } from './article-support.js'

const nextLinkId = (links: readonly { id: string }[]): string => nextNumberedId(links.map((l) => l.id), (n) => `lk${n}`, links.length + 1)
const SUPPORT_STATUSES = { none: 'none', attached: 'attached' } as const

export interface ArticleOpsContext {
  store: ArticleStoreLike
  opts: ArticleServiceOptionsLike
  now: () => string
  newId: () => string
  checker: () => string | undefined
  writer: () => string | undefined
  restoreNeedsApproval: () => Promise<boolean>
}

type Reason = { ok: boolean; reason?: string }
const OK: Reason = { ok: true }

/**
 * What each of these methods computes from the loaded article. The loading, the saving (only when an entry gives a record to save) and the
 * result are the shared `article_ops` part's; every entry keeps the name, the arguments and the result of the method it replaced.
 */
export function oldArticleOps(c: ArticleOpsContext) {
  const { opts, now } = c
  const withMeta = (b: ArticleBundle, meta: ArticleMeta): ArticleBundle => ({ ...b, meta })
  return {
    /** Only the writer clears a section's needs-review (or sets it held / clean). */
    setReview: (b: ArticleBundle, sectionId: string, state: 'clean' | 'held' | 'needs_review') => {
      const r = setSectionReview(b.meta, sectionId, state, undefined, 'writer', now())
      if (!r.ok) return gives({ ok: false, reason: r.reason } as Reason)
      return saves(withMeta(b, r.meta), OK)
    },
    /** The writer draws a link by hand. */
    addDependency: (b: ArticleBundle, from: string, to: string, kind: DependencyKind) => {
      const r = addDrawnLink(b.meta, from, to, kind, now())
      if (!r.ok) return gives(r as { ok: false; reason: string })
      return saves(withMeta(b, r.meta), { ok: true } as { ok: true })
    },
    /** Only the writer confirms a proposed link, or removes any link. */
    confirmDependency: (b: ArticleBundle, linkId: string) => {
      const r = confirmLink(b.meta, linkId, 'writer')
      if (!r.ok) return gives(r as Reason)
      return saves(withMeta(b, r.meta), OK)
    },
    removeDependency: (b: ArticleBundle, linkId: string) => {
      const r = removeLink(b.meta, linkId, 'writer')
      if (!r.ok) return gives(r as Reason)
      return saves(withMeta(b, r.meta), OK)
    },
    /** Attaches a stored source to the text in a range (a phrase, a sentence or what is selected), creating a claim for that text if there is none. */
    attachSourceToText: (b: ArticleBundle, range: TextRange, sourceId: string) => {
      const r = attachSourceToText(b.meta, b.markdown, range, sourceId, now())
      if (!r.ok) return gives(r as { ok: false; reason: string })
      return saves(withMeta(b, r.meta), { ok: true, claimIds: r.claimIds, createdClaim: r.createdClaim } as { ok: true; claimIds: string[]; createdClaim: boolean })
    },
    /** A source stored without saying what it is for: the assistant proposes which claims it bears on, and the writer confirms. */
    proposeLinksForSource: async (b: ArticleBundle, sourceId: string, modelOverride?: string) => {
      const model = modelOverride ?? c.checker()
      const r = await proposeSourceLinks({ meta: b.meta, sourceId, now: now() }, opts.llm, model, opts.onUsage)
      return r.status === 'proposed' && r.added.length > 0 ? saves(withMeta(b, r.meta), r) : gives(r)
    },
    /** The writer removes a source from a claim (the link only; the stored source stays). Proposals and drawn links alike. */
    detachSource: (b: ArticleBundle, claimId: string, sourceId: string) => {
      const link = b.meta.links.find((l) => l.kind === 'supported_by' && l.from.id === claimId && l.to.id === sourceId)
      if (!link) return gives({ ok: false, reason: 'That source is not attached to that claim.' } as Reason)
      const r = removeLink(b.meta, link.id, 'writer')
      if (!r.ok) return gives(r as Reason)
      const claims = claimsAfterDetach(r.meta.claims, r.meta.links, 'supported_by', claimId, SUPPORT_STATUSES)
      return saves(withMeta(b, { ...r.meta, claims }), OK)
    },
    addIdea: (b: ArticleBundle, input: { text: string; origin?: Idea['origin']; model?: string; sectionId?: string }) => {
      const r = addIdea(b.meta, { ...input, origin: input.origin ?? 'writer' }, now())
      if (!r.ok) return gives(r as { ok: false; reason: string })
      return saves(withMeta(b, r.meta), { ok: true, idea: r.idea } as { ok: true; idea: Idea })
    },
    updateIdea: (b: ArticleBundle, ideaId: string, patch: { text?: string; sectionId?: string | null; state?: Idea['state'] }) => {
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
    },
    /** Adds a line to the end of the scratchpad (a chat answer worth keeping). */
    appendToScratchpad: (b: ArticleBundle, text: string) => (!text.trim() ? gives(undefined) : saves(withMeta(b, { ...b.meta, scratchpad: appendBlock(b.meta.scratchpad, text) }), undefined)),
    /** The assistant proposes new ideas from the article, the sources and what the writer asked for. They are added as open ideas, marked with the model. */
    suggestIdeas: async (b: ArticleBundle, request?: string, modelOverride?: string) => {
      const model = modelOverride ?? c.writer()
      const r = await suggestIdeas({ meta: b.meta, markdown: b.markdown, request, now: now(), modelName: model }, opts.llm, model, opts.onUsage)
      return r.status === 'suggested' && r.added.length > 0 ? saves(withMeta(b, r.meta), r) : gives(r)
    },
    setBrief: (b: ArticleBundle, brief: Brief) => saves(withMeta(b, setBrief(b.meta, brief)), undefined),
    /** Gives the article a copy of a saved profile (null removes it). A later edit of the saved profile does not change articles that already use it until the writer applies it again. */
    useProfile: async (b: ArticleBundle, profileId: string | null) => {
      const profile = profileId === null ? null : (await loadProfiles(c.store)).find((p) => p.id === profileId)
      if (profile === undefined) return gives({ ok: false, reason: `No profile ${profileId}.` } as Reason)
      return saves(withMeta(b, applyProfile(b.meta, profile)), OK)
    },
    addComment: (b: ArticleBundle, range: TextRange, text: string) => {
      const r = addCommentOnText(b.meta, b.markdown, range, text, now())
      if (!r.ok) return gives(r as { ok: false; reason: string })
      return saves(withMeta(b, r.meta), { ok: true } as { ok: true })
    },
    editComment: (b: ArticleBundle, commentId: string, patch: { text?: string; decision?: string }) => {
      const r = editTextItem(b.meta.comments, commentId, patch, { required: 'text', optional: 'decision', missingReason: `No comment ${commentId}.`, emptyReason: 'A comment needs some text.' })
      if (!r.ok) return gives(r as Reason)
      return saves(withMeta(b, { ...b.meta, comments: r.items }), OK)
    },
    editCorrection: (b: ArticleBundle, correctionId: string, patch: { note?: string; supersedes?: string }) => {
      const r = editTextItem(b.meta.corrections, correctionId, patch, { required: 'note', optional: 'supersedes', missingReason: `No correction ${correctionId}.`, emptyReason: 'A correction needs some text.' })
      if (!r.ok) return gives(r as Reason)
      return saves(withMeta(b, { ...b.meta, corrections: r.items }), OK)
    },
    /** Editing a source's passage replaces it as the writer's own new text, so checks made against the old passage stop counting until they are run again. */
    editSource: (b: ArticleBundle, sourceId: string, patch: { address?: string; note?: string; passage?: string }) => {
      const src = b.meta.sources.find((x) => x.id === sourceId)
      if (!src) return gives({ ok: false, reason: `No source ${sourceId}.` } as Reason)
      let next = { ...src }
      if (patch.address !== undefined) next.address = patch.address.trim() || undefined
      if (patch.note !== undefined) next.note = patch.note.trim() || undefined
      if (patch.passage !== undefined && patch.passage !== src.passage) next = { ...acceptNewPassage(next, patch.passage, now()), fetchedPassage: undefined }
      return saves(withMeta(b, { ...b.meta, sources: updateById(b.meta.sources, sourceId, () => next) }), OK)
    },
    /** Renames a saved version. A published version is frozen, label included. */
    renameVersion: (b: ArticleBundle, index: number, label: string) => {
      const snap = b.snapshots[index]
      if (!snap) return gives({ ok: false, reason: `No version ${index}.` } as Reason)
      if (snap.kind === 'published') return gives({ ok: false, reason: 'A published version is frozen.' } as Reason)
      const relabelled = relabelSnapshot(b.snapshots, index, label)
      if (!relabelled.ok) return gives({ ok: false, reason: relabelled.reason } as Reason)
      return saves({ ...b, snapshots: relabelled.list }, OK)
    },
    /** The writer changes the replacement text of a waiting suggestion before accepting it. */
    editSuggestion: (b: ArticleBundle, suggestionId: string, replacement: string) => {
      const r = editProposal(b.meta.suggestions, suggestionId, replacement, { unknown: (i) => `No suggestion ${i}.`, notPending: (i, st) => `Suggestion ${i} is ${st}, not pending.` })
      if (!r.ok) return gives({ ok: false, reason: r.reason } as Reason)
      return saves(withMeta(b, { ...b.meta, suggestions: r.list }), OK)
    },
    rejectSuggestionById: (b: ArticleBundle, suggestionId: string) => {
      const r = rejectSuggestion(b.meta, suggestionId)
      if (!r.ok) return gives({ ok: false, reason: r.reason } as Reason)
      return saves(withMeta(b, r.meta), OK)
    },
    /** The writer ties a claim to a source: a hand-drawn supported_by link, which the assistant can never remove. */
    attachSource: (b: ArticleBundle, claimId: string, sourceId: string) => {
      if (!b.meta.claims.some((x) => x.id === claimId)) throw new Error(`No claim ${claimId}.`)
      if (!b.meta.sources.some((s) => s.id === sourceId)) throw new Error(`No source ${sourceId}.`)
      if (hasSupportLink(b.meta.links, 'supported_by', claimId, sourceId)) return gives(undefined)
      const link: Link = { id: nextLinkId(b.meta.links), from: { type: 'claim', id: claimId }, to: { type: 'source', id: sourceId }, kind: 'supported_by', origin: 'drawn', at: now() }
      return saves(withMeta(b, { ...b.meta, ...withSupportLink(b.meta, claimId, link, SUPPORT_STATUSES) }), undefined)
    },
    /** The writer takes the new text a re-read found: it becomes the stored passage, so checks made on the old text stop counting until run again. */
    acceptSourceChange: (b: ArticleBundle, sourceId: string) => {
      const accepted = acceptHeldText(b.meta.sources.find((x) => x.id === sourceId), now())
      if (!accepted.ok) return gives({ ok: false, reason: 'There is no new text waiting.' } as Reason)
      return saves(withMeta(b, { ...b.meta, sources: updateById(b.meta.sources, sourceId, () => accepted.source) }), OK)
    },
    /** Every version, newest first, each with what changed since the version before it (the oldest has nothing to compare with). */
    history: (b: ArticleBundle) =>
      gives(
        b.snapshots
          .map((s, index) => ({
            index,
            kind: s.kind,
            label: s.label,
            at: s.at,
            readiness: s.readiness,
            change: summarizeChange(index === 0 ? undefined : { markdown: b.snapshots[index - 1].markdown, meta: b.snapshots[index - 1].meta }, { markdown: s.markdown, meta: s.meta }),
          }))
          .reverse() as { index: number; kind: Snapshot['kind']; label?: string; at: string; readiness: Snapshot['readiness']; change: ChangeSummary }[],
      ),
    /** What the working article has changed since the latest saved version; undefined when nothing was saved yet. */
    changeSinceLastVersion: (b: ArticleBundle) => {
      const last = b.snapshots[b.snapshots.length - 1]
      return gives((last ? summarizeChange({ markdown: last.markdown, meta: last.meta }, { markdown: b.markdown, meta: b.meta }) : undefined) as ChangeSummary | undefined)
    },
    /** What changed between a stored version and the article now (text, claim status, sources, readiness). */
    compareWithCurrent: (b: ArticleBundle, index: number) => {
      const snap = b.snapshots[index]
      if (!snap) throw new Error(`No version ${index}.`)
      return gives(compareVersions({ markdown: snap.markdown, meta: snap.meta }, { markdown: b.markdown, meta: b.meta }) as VersionComparison)
    },
    /**
     * Restoring makes a new working version from an old one and rewrites no history. The present article is saved as a checkpoint first,
     * so nothing is lost. Reviewer comments and the writer's corrections are the record of the conversation, not of the text, so they stay as they are.
     */
    restore: async (b: ArticleBundle, index: number, approvedFingerprint?: string) => {
      if (!b.snapshots[index]) throw new Error(`No version ${index}.`)
      // Behind the `restoreNeedsApproval` feature (default off): without it the restore applies at once, as it always did.
      if ((await c.restoreNeedsApproval()) === true && !(await restoreApproved(b.snapshots, index, b.markdown, approvedFingerprint))) {
        throw new Error('Restoring an earlier version needs your approval first.')
      }
      const r = restoreVersion<Snapshot, ArticleBundle>(b.snapshots, index, {
        present: createSnapshot('checkpoint', b.markdown, b.meta, now(), 'Before restoring an earlier version'),
        rules: writeRetention(),
        restore: (snap, _present) => {
          const restored = restoreSnapshot(snap)
          const meta: ArticleMeta = { ...restored.meta, status: 'drafting', comments: b.meta.comments, corrections: b.meta.corrections }
          return { markdown: restored.markdown, meta, snapshots: [] }
        },
      })
      if (!r.ok) throw new Error(r.reason)
      const next: ArticleBundle = { ...r.working, snapshots: r.list }
      return saves(next, next)
    },
    /** What an approval of restoring a version shows and signs (the version, and a fingerprint bound to it and to the present text). */
    stageRestore: async (b: ArticleBundle, index: number) => {
      const r = await stageRestoreOf(b.snapshots, index, b.markdown)
      if (!r.ok) throw new Error(r.reason)
      return gives(r.staged as StagedRestore)
    },
    addSource: (b: ArticleBundle, input: { kind: Source['kind']; address?: string; passage?: string; note?: string; lines?: LineRange }) => {
      const sourceId = nextNumberedId(b.meta.sources.map((s) => s.id), (n) => `src${n}`, b.meta.sources.length + 1)
      const repo = input.address ? parseRepoFileLink(input.address) : undefined
      // A link to a repository file is a code source; the lines of its #L10-L20 fragment are the lines kept.
      const kind = repo && input.kind === 'web' ? 'code' : input.kind
      const source = createSource({ id: sourceId, ...input, kind, lines: input.lines ?? repo?.lines, now: now() })
      return saves(withMeta(b, { ...b.meta, sources: [...b.meta.sources, source] }), source.id)
    },
    checkClaim: async (b: ArticleBundle, claimId: string, modelOverride?: string) => {
      const model = modelOverride ?? c.checker()
      const check = await checkClaimSupport({ meta: b.meta, markdown: b.markdown, claimId, modelName: opts.modelName ?? model ?? 'model', now: now() }, opts.llm, model, opts.onUsage)
      return check.meta !== b.meta ? saves(withMeta(b, check.meta), check) : gives(check)
    },
    /** A page found by search is tied to the claim by a proposed link, which the writer can confirm or dismiss like any other proposal. */
    attachProposed: (b: ArticleBundle, claimId: string, sourceId: string, title: string) => {
      const link: Link = { id: nextLinkId(b.meta.links), from: { type: 'claim', id: claimId }, to: { type: 'source', id: sourceId }, kind: 'supported_by', origin: 'proposed', reason: `Found by a search${title ? `: ${title.slice(0, 120)}` : ''}`, at: now() }
      return saves(withMeta(b, { ...b.meta, ...withSupportLink(b.meta, claimId, link, SUPPORT_STATUSES) }), undefined)
    },
    /** Removes sources this run added and the links to them; a claim left with none goes back to having no source. */
    dropFoundSources: (b: ArticleBundle, claimId: string, sourceIds: string[]) => {
      const next = withoutFoundSources(b.meta, claimId, sourceIds, 'source', (rest) => sourcesForClaim({ ...b.meta, ...rest }, claimId).length, { sourceStatus: 'none', check: undefined } as Partial<Claim>)
      return saves(withMeta(b, { ...b.meta, ...next }), undefined)
    },
    /** Settles a claim with the verdict of a repository search and the check that backs it, with the fingerprints of the sources that search added. */
    settleClaim: (b: ArticleBundle, claimId: string, verdict: string, reason: string, added: string[], model?: string) => {
      const fingerprints: Record<string, string> = {}
      for (const s of b.meta.sources) if (added.includes(s.id) && s.fingerprint) fingerprints[s.id] = s.fingerprint
      const claims = b.meta.claims.map((x): Claim => (x.id === claimId ? { ...x, sourceStatus: verdict as Claim['sourceStatus'], needsRecheck: undefined, check: { ranAt: now(), model: opts.modelName ?? model ?? 'model', reason: reason || 'No reason given.', claimText: x.quote, sourceFingerprints: fingerprints } } : x))
      return saves(withMeta(b, { ...b.meta, claims }), undefined)
    },
    /** Saves the article as it is now as a named version the writer can come back to. */
    saveVersion: (b: ArticleBundle, label?: string) => saves({ ...b, snapshots: addSnapshot(b.snapshots, createSnapshot('checkpoint', b.markdown, b.meta, now(), label?.trim() || 'Saved by you')) }, undefined),
    /** A dated, frozen snapshot (D4). Publishing is always allowed (D3); the snapshot records the readiness counts at that moment. */
    publish: (b: ArticleBundle, label?: string) => {
      const snapshot = createSnapshot('published', b.markdown, b.meta, now(), label)
      const next: ArticleBundle = { ...b, meta: { ...b.meta, status: 'published' }, snapshots: [...b.snapshots, snapshot] }
      return saves(next, next)
    },
  }
}
