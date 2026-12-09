// The model-judged steps over an article's record (dependencies between sections, links from a source to claims, the effect of a change or of a
// changed source, new ideas) and the grouping of what needs the writer into issue batches. Each step is the same sequence: build the question from the
// record, ask once, check the shape, apply every item with the record's own rules, give a failed result when there is no usable answer. The wording
// (system prompts, texts) and the record rules (how a section is flagged, how an idea is added) are the app's and come in as parameters.
// Shared part (parts.article_judges). Pure: no node:* and no DOM imports.
import type { ILLMClient, TokenUsage } from '../llm-client'
import { askAndApply } from './ask-and-apply'
import { listAnswer, objectWithList, textOr } from './answer-reading'
import { applyImpact, applySourceImpacts, linkedItemIds, openingOf } from './impact-resolution'
import { proposedLink, wouldCycle, type GraphLink } from './link-graph'
import { clipItemLabel, spanTouches } from './issue-batches'
import { wrapUntrusted } from './untrusted-wrap'

/** What every step shares: the client, the model for the call and the usage listener. */
export interface ArticleJudgeCall {
  client: ILLMClient
  model?: string
  onUsage?: (usage: TokenUsage) => void
}

type SectionLike = { id: string; heading: string; span: { start: number; end: number } }
type LinkRecord = GraphLink & { id: string }
type Obj = Record<string, unknown>
const listSchema = (key: string): Obj => ({ type: 'object', properties: { [key]: { type: 'array', items: { type: 'object' } } }, required: [key] })
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

// ----------------------------------------------------------------------------- dependencies between sections

export interface DependencyProposalOf<M, L> {
  status: 'proposed' | 'failed'
  meta: M
  added: L[]
  skipped: string[]
  reason?: string
}

export interface DependencyJudgeConfig {
  callType: string
  system: string
  /** The kinds a dependency link can have; the first is the default for an unreadable kind, `repeats` the one that is not checked for a circle. */
  kinds: readonly [string, string]
  maxSectionChars: number
}

/** The model proposes dependencies between sections; each is checked (both sections exist, not itself, not already there, no circle) before it is added as a proposed link. */
export async function proposeSectionDependencies<M extends { sections: SectionLike[]; links: L[] }, L extends LinkRecord>(
  input: { meta: M; markdown: string; now: string },
  call: ArticleJudgeCall,
  config: DependencyJudgeConfig,
): Promise<DependencyProposalOf<M, L>> {
  const { meta, markdown, now } = input
  const [firstKind, secondKind] = config.kinds
  const isDependency = (l: L): boolean => config.kinds.includes(l.kind) && l.from.type === 'section' && l.to.type === 'section'
  const failed: DependencyProposalOf<M, L> = { status: 'failed', meta, added: [], skipped: [] }
  if (meta.sections.length < 2) return { status: 'proposed', meta, added: [], skipped: [] }
  return askAndApply<Obj[], DependencyProposalOf<M, L>>({
    ...call, callType: config.callType, system: config.system, schema: listSchema('links'),
    input: {
      sections: meta.sections.map((s) => {
        const text = markdown.slice(s.span.start, s.span.end).trim()
        return { id: s.id, heading: s.heading, text: wrapUntrusted(text.length > config.maxSectionChars ? `${text.slice(0, config.maxSectionChars)}…` : text) }
      }),
      links: meta.links.filter(isDependency).map((l) => ({ from: l.from.id, to: l.to.id, kind: l.kind })),
    },
    read: listAnswer<Obj>('links'),
    failed: (reason) => ({ ...failed, reason }),
    apply: (list) => {
      let next = meta
      const added: L[] = []
      const skipped: string[] = []
      for (const item of list) {
        const from = str(item?.from)
        const to = str(item?.to)
        const kind = item?.kind === secondKind ? secondKind : firstKind
        if (!next.sections.some((s) => s.id === from) || !next.sections.some((s) => s.id === to)) {
          skipped.push(`${from} -> ${to}: names a section that does not exist`)
          continue
        }
        if (from === to) {
          skipped.push(`${from}: a section cannot depend on itself`)
          continue
        }
        if (next.links.some((l) => l.kind === kind && l.from.id === from && l.to.id === to)) continue
        if (kind === firstKind && wouldCycle(next.links, firstKind, 'section', from, to)) {
          skipped.push(`${from} -> ${to}: would make a circle`)
          continue
        }
        const link = proposedLink<L>(next.links, { from: { type: 'section', id: from }, to: { type: 'section', id: to }, kind, confidence: item.confidence, reason: typeof item.reason === 'string' ? item.reason : undefined, now, make: (base) => base as L })
        added.push(link)
        next = { ...next, links: [...next.links, link] }
      }
      return { status: 'proposed', meta: next, added, skipped }
    },
  })
}

// ----------------------------------------------------------------------------- links from a source to claims

export interface SourceLinkProposalOf<M, L> {
  status: 'proposed' | 'failed'
  meta: M
  added: L[]
  skipped: string[]
}

/** The model says which factual claims a stored source bears on; each proposal waits for the writer as a proposed `supported_by` link. */
export async function proposeSourceClaimLinks<M extends { sources: { id: string; passage?: string }[]; claims: { id: string; kind: string; quote: string }[]; links: L[] }, L extends LinkRecord>(
  input: { meta: M; sourceId: string; now: string },
  call: ArticleJudgeCall,
  config: { callType: string; system: string },
): Promise<SourceLinkProposalOf<M, L>> {
  const { meta, now } = input
  const failed: SourceLinkProposalOf<M, L> = { status: 'failed', meta, added: [], skipped: [] }
  const source = meta.sources.find((s) => s.id === input.sourceId)
  const factual = meta.claims.filter((c) => c.kind === 'factual')
  if (!source || !source.passage?.trim() || factual.length === 0) return { status: 'proposed', meta, added: [], skipped: [] }
  return askAndApply<Obj[], SourceLinkProposalOf<M, L>>({
    ...call, callType: config.callType, system: config.system, schema: listSchema('claims'),
    input: { source: wrapUntrusted(source.passage), claims: factual.map((c) => ({ id: c.id, text: c.quote })) },
    read: listAnswer<Obj>('claims'),
    failed: () => failed,
    apply: (list) => {
      let next = meta
      const added: L[] = []
      const skipped: string[] = []
      for (const item of list) {
        const claimId = str(item?.claimId)
        if (!factual.some((c) => c.id === claimId)) {
          skipped.push(`claim "${claimId}" does not exist`)
          continue
        }
        if (next.links.some((l) => l.kind === 'supported_by' && l.from.id === claimId && l.to.id === input.sourceId)) continue
        const relation = typeof item.relation === 'string' ? item.relation : 'related'
        const reason = str(item.reason)
        const link = proposedLink<L>(next.links, { from: { type: 'claim', id: claimId }, to: { type: 'source', id: input.sourceId }, kind: 'supported_by', confidence: item.confidence, reason: `${relation}${reason ? `: ${reason}` : ''}`, now, make: (base) => base as L })
        added.push(link)
        next = { ...next, links: [...next.links, link] }
      }
      return { status: 'proposed', meta: next, added, skipped }
    },
  })
}

// ----------------------------------------------------------------------------- the effect of a change

export type ChangeKind = { kind: 'text_edited'; sectionIds: string[]; summary: string } | { kind: 'correction'; note: string; supersedes?: string }

export interface ResolveResultOf<M, L> {
  status: 'resolved' | 'not_resolved'
  meta: M
  flagged: { sectionId: string; reason: string }[]
  proposedLinks: L[]
  skipped: string[]
}

export interface ResolveConfig<M, L> {
  callType: string
  system: string
  /** The kinds whose links choose where to look first, and that a proposed link can have (the first is the default). */
  linkedKinds: readonly string[]
  openingChars: number
  /** An article this long or shorter is sent whole. */
  fullTextBudget: number
  /** The record's rule for marking a section: it can mark needs-review, never clear it. */
  flagSection(meta: M, sectionId: string, reason: string): { ok: true; meta: M } | { ok: false; reason: string }
}

/** Section ids connected to the changed ones by a link of the given kinds, in either direction. */
export const linkedSections = (links: readonly GraphLink[], kinds: readonly string[], changed: readonly string[]): Set<string> => linkedItemIds(links, kinds, 'section', changed)

/** After a change a model judges which other sections are affected and what links to propose; ids are checked, the record's rules decide what is applied. */
export async function resolveSectionImpact<M extends { sections: SectionLike[]; links: L[] }, L extends LinkRecord & { origin: string }>(
  input: { meta: M; markdown: string; change: ChangeKind; now: string },
  call: ArticleJudgeCall,
  config: ResolveConfig<M, L>,
): Promise<ResolveResultOf<M, L>> {
  const { meta, markdown, change, now } = input
  const failed: ResolveResultOf<M, L> = { status: 'not_resolved', meta, flagged: [], proposedLinks: [], skipped: [] }
  const changed = change.kind === 'text_edited' ? change.sectionIds.filter((id) => meta.sections.some((s) => s.id === id)) : []
  const linked = linkedSections(meta.links, config.linkedKinds, changed)
  const wholeArticle = markdown.length <= config.fullTextBudget
  return askAndApply<{ affected: unknown[]; newLinks?: unknown }, ResolveResultOf<M, L>>({
    ...call, callType: config.callType, system: config.system, schema: { type: 'object', properties: { affected: { type: 'array', items: { type: 'object' } }, newLinks: { type: 'array', items: { type: 'object' } } }, required: ['affected'] },
    input: {
      change: change.kind === 'text_edited' ? { kind: change.kind, summary: change.summary } : { kind: change.kind, note: change.note, supersedes: change.supersedes },
      changedSections: changed,
      sections: meta.sections.map((s) => {
        const text = markdown.slice(s.span.start, s.span.end)
        return { id: s.id, heading: s.heading, text: wrapUntrusted(wholeArticle || changed.includes(s.id) || linked.has(s.id) ? text : openingOf(text, config.openingChars)) }
      }),
      links: meta.links.filter((l) => config.linkedKinds.includes(l.kind)).map((l) => ({ from: l.from.id, to: l.to.id, kind: l.kind, origin: l.origin })),
    },
    read: objectWithList<{ affected: unknown[]; newLinks?: unknown }>('affected'),
    failed: () => failed,
    apply: (parsed) => {
      const sectionIds = new Set(meta.sections.map((s) => s.id))
      const r = applyImpact<M, L>(meta, parsed, changed, {
        itemExists: (id) => sectionIds.has(id),
        flag: (m, id, reason) => config.flagSection(m, id, reason),
        linkExists: (m, kind, from, to) => m.links.some((l) => l.kind === kind && l.from.id === from && l.to.id === to),
        addLink: (m, l) => {
          const link = proposedLink<L>(m.links, { from: { type: 'section', id: l.from }, to: { type: 'section', id: l.to }, kind: l.kind, confidence: l.confidence, reason: l.reason, now, make: (base) => base as L })
          return { meta: { ...m, links: [...m.links, link] }, link }
        },
        linkKind: (raw) => (raw === config.linkedKinds[1] ? config.linkedKinds[1]! : config.linkedKinds[0]!),
        words: { defaultReason: (reason) => textOr(reason, 'Something it depends on changed.'), missingItem: (id) => `affected section "${id}" does not exist`, missingLinkEnd: (from, to) => `link ${from} -> ${to} names a section that does not exist` },
      })
      return { status: 'resolved', ...r }
    },
  })
}

export interface SourceChangeResultOf<M> {
  status: 'assessed' | 'not_assessed'
  meta: M
  impacts: { claimId: string; impact: 'none' | 'recheck' | 'likely_wrong'; reason: string }[]
}

/** Whether a source whose text changed matters to the claims that cite it: a claim that matters gets a recheck mark; a likely wrong one also flags its section. */
export async function assessSourceImpact<M extends { claims: { id: string; quote: string; sectionId?: string }[]; links: LinkRecord[] }>(
  input: { meta: M; sourceId: string; before: string; after: string },
  call: ArticleJudgeCall,
  config: { callType: string; system: string; markRecheck(meta: M, claimId: string): M; flagSection(meta: M, sectionId: string, reason: string): M },
): Promise<SourceChangeResultOf<M>> {
  const { meta } = input
  const claimIds = meta.links.filter((l) => l.kind === 'supported_by' && l.to.type === 'source' && l.to.id === input.sourceId && l.from.type === 'claim').map((l) => l.from.id)
  const claims = meta.claims.filter((c) => claimIds.includes(c.id))
  const failed: SourceChangeResultOf<M> = { status: 'not_assessed', meta, impacts: [] }
  if (claims.length === 0) return { status: 'assessed', meta, impacts: [] }
  return askAndApply<{ impacts: unknown[] }, SourceChangeResultOf<M>>({
    ...call, callType: config.callType, system: config.system, schema: listSchema('impacts'),
    input: { before: wrapUntrusted(input.before), after: wrapUntrusted(input.after), claims: claims.map((c) => ({ id: c.id, text: c.quote })) },
    read: objectWithList<{ impacts: unknown[] }>('impacts'),
    failed: () => failed,
    apply: (parsed) => {
      const r = applySourceImpacts<M>(meta, parsed.impacts, {
        claimIds: claims.map((c) => c.id),
        recheck: (m, id) => config.markRecheck(m, id),
        flagSection: (m, id, reason) => config.flagSection(m, m.claims.find((c) => c.id === id)?.sectionId as string, `A source changed: ${reason || 'a claim here may no longer hold.'}`),
      })
      return { status: 'assessed', meta: r.meta, impacts: r.impacts }
    },
  })
}

// ----------------------------------------------------------------------------- ideas

export interface IdeaSuggestionOf<M, I> {
  status: 'suggested' | 'failed'
  meta: M
  added: I[]
}

/** The model proposes up to `max` new ideas; the record's own add rule (`addIdea`) decides which are kept. */
export async function suggestNewIdeas<M extends { sections: SectionLike[]; sources: { address?: string; kind: string; passage?: string }[]; ideas?: { text: string; state: string }[] }, I>(
  input: { meta: M; markdown: string; request?: string; now: string; modelName?: string },
  call: ArticleJudgeCall,
  config: { callType: string; system: string; max: number; styleGuide(meta: M): string | undefined; addIdea(meta: M, idea: { text: string; model?: string; sectionId?: string }, now: string): { ok: true; meta: M; idea: I } | { ok: false } },
): Promise<IdeaSuggestionOf<M, I>> {
  const failed: IdeaSuggestionOf<M, I> = { status: 'failed', meta: input.meta, added: [] }
  return askAndApply<Obj[], IdeaSuggestionOf<M, I>>({
    ...call, callType: config.callType, system: config.system, schema: listSchema('ideas'),
    input: {
      article: input.markdown,
      sections: input.meta.sections.map((s) => ({ id: s.id, heading: s.heading })),
      sources: input.meta.sources.filter((s) => s.passage?.trim()).map((s) => ({ name: s.address ?? s.kind, passage: wrapUntrusted((s.passage as string).slice(0, 2000)) })),
      ideas: (input.meta.ideas ?? []).filter((i) => i.state !== 'dropped').map((i) => i.text),
      request: input.request?.trim() ?? '',
      styleGuide: config.styleGuide(input.meta) || undefined,
    },
    read: listAnswer<Obj>('ideas'),
    failed: () => failed,
    apply: (list) => {
      let meta = input.meta
      const added: I[] = []
      for (const item of list.slice(0, config.max)) {
        const sectionId = typeof item?.sectionId === 'string' && meta.sections.some((s) => s.id === item.sectionId) ? item.sectionId : undefined
        const r = config.addIdea(meta, { text: str(item?.text), model: input.modelName ?? call.model, sectionId }, input.now)
        if (!r.ok) continue
        meta = r.meta
        added.push(r.idea)
      }
      return { status: 'suggested', meta, added }
    },
  })
}

// ----------------------------------------------------------------------------- issues in batches

export interface IssueItemOf { id: string; label: string; detail?: string }
export interface IssueBatchOf<C extends string> { category: C; title: string; items: IssueItemOf[]; needsYourChoice?: IssueItemOf[] }

/** The record shape the grouping reads. */
export interface IssueMeta {
  suggestions: { id: string; state: string; span: { start: number; end: number; quote: string }; replacement: string; reason?: string }[]
  comments: { id: string; label?: string; text: string; state: string; decision?: string; conflictsWith: string[]; span?: { start: number; end: number } }[]
  claims: { id: string; quote: string; position: number }[]
  sections: { id: string; heading: string; span: { start: number; end: number }; review: { state: string; reason?: string } }[]
  links: { id: string; kind: string; origin: string; reason?: string; from: { type: string; id: string }; to: { type: string; id: string } }[]
}

/** What the article's own rules decide for the grouping: which claims can be checked, which are unsupported and why. */
export interface IssueGroupingRules<M, Claim> {
  checkable(meta: M): Claim[]
  unsupported(meta: M): (Claim & { id: string; quote: string })[]
  unsupportedDetail(meta: M, claim: Claim): string
  titles: Record<string, string>
}

/** Everything that needs the writer's attention, grouped by what it is, in the fixed order of the categories; empty groups are left out. */
export function collectIssueBatches<M extends IssueMeta, Claim extends { id: string; quote: string }>(meta: M, rules: IssueGroupingRules<M, Claim>): IssueBatchOf<string>[] {
  const clip = clipItemLabel
  const open = meta.comments.filter((c) => c.state === 'open')
  const sectionName = (id: string): string => meta.sections.find((s) => s.id === id)?.heading || '(opening)'
  const proposedSectionLinks = meta.links.filter((l) => l.origin === 'proposed' && l.from.type === 'section')
  const proposedSourceLinks = meta.links.filter((l) => l.origin === 'proposed' && l.kind === 'supported_by')
  const t = rules.titles
  const all: IssueBatchOf<string>[] = [
    { category: 'suggestions', title: t.suggestions!, items: meta.suggestions.filter((s) => s.state === 'pending').map((s) => ({ id: s.id, label: clip(`${s.span.quote} → ${s.replacement}`), detail: s.reason })) },
    {
      category: 'comments', title: t.comments!,
      items: open.filter((c) => c.conflictsWith.length === 0).map((c) => ({ id: c.id, label: `${c.label ?? c.id}: ${clip(c.text)}`, detail: c.decision })),
      needsYourChoice: open.filter((c) => c.conflictsWith.length > 0).map((c) => ({ id: c.id, label: `${c.label ?? c.id}: ${clip(c.text)}` })),
    },
    { category: 'checkable', title: t.checkable!, items: rules.checkable(meta).map((c) => ({ id: c.id, label: clip(c.quote) })) },
    { category: 'unsupported', title: t.unsupported!, items: rules.unsupported(meta).map((c) => ({ id: c.id, label: clip(c.quote), detail: rules.unsupportedDetail(meta, c) })) },
    { category: 'sections', title: t.sections!, items: meta.sections.filter((s) => s.review.state === 'needs_review').map((s) => ({ id: s.id, label: sectionName(s.id), detail: s.review.reason })) },
    {
      category: 'links', title: t.links!,
      items: [
        ...proposedSectionLinks.map((l) => ({ id: l.id, label: `${sectionName(l.from.id)} ${l.kind === 'repeats' ? 'repeats' : 'rests on'} ${sectionName(l.to.id)}`, detail: l.reason })),
        ...proposedSourceLinks.map((l) => ({ id: l.id, label: `A source for: ${clip(meta.claims.find((c) => c.id === l.from.id)?.quote ?? l.from.id, 60)}`, detail: l.reason })),
      ],
    },
    { category: 'stale', title: t.stale!, items: meta.suggestions.filter((s) => s.state === 'stale').map((s) => ({ id: s.id, label: clip(`${s.span.quote} → ${s.replacement}`) })) },
  ]
  return all.filter((b) => b.items.length > 0 || (b.needsYourChoice?.length ?? 0) > 0)
}

/** The record cut down to what bears on one piece of text, so grouping the result lists only the issues there. */
export function recordInRange<M extends IssueMeta & { corrections?: unknown[] }>(meta: M, range: { start: number; end: number }): M {
  const touches = (a: { start: number; end: number }): boolean => spanTouches(range, a)
  const claims = meta.claims.filter((c) => touches({ start: c.position, end: c.position + c.quote.length }))
  const sections = meta.sections.filter((s) => touches(s.span))
  return {
    ...meta,
    suggestions: meta.suggestions.filter((s) => touches(s.span)),
    comments: meta.comments.filter((c) => c.span && touches(c.span)),
    claims,
    sections,
    links: meta.links.filter((l) => (l.from.type === 'section' && sections.some((s) => s.id === l.from.id)) || (l.from.type === 'claim' && claims.some((c) => c.id === l.from.id))),
    corrections: [],
  }
}
