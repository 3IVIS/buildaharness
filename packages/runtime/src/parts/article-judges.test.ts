import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { assessSourceImpact, collectIssueBatches, proposeSectionDependencies, proposeSourceClaimLinks, recordInRange, resolveSectionImpact, suggestNewIdeas, type IssueMeta } from './article-judges'

class Scripted implements ILLMClient {
  sent: ChatMessage[][] = []
  constructor(private readonly replies: (string | Error)[]) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(messages: ChatMessage[]): Promise<LLMStructuredResponse> {
    this.sent.push(messages)
    const r = this.replies[this.sent.length - 1]
    if (r instanceof Error) throw r
    return { content: r ?? '' }
  }
}

type Link = { id: string; kind: string; origin: string; from: { type: string; id: string }; to: { type: string; id: string }; reason?: string }
const sections = [{ id: 's1', heading: 'A', span: { start: 0, end: 10 } }, { id: 's2', heading: 'B', span: { start: 10, end: 20 } }]
const MD = '0123456789abcdefghij'

describe('article judges (parts.article_judges)', () => {
  it('proposes dependencies and skips unknown ids, self links, duplicates and circles', async () => {
    const meta = { sections, links: [{ id: 'lk1', kind: 'rests_on', origin: 'drawn', from: { type: 'section', id: 's2' }, to: { type: 'section', id: 's1' } }] as Link[] }
    const client = new Scripted([JSON.stringify({ links: [{ from: 's1', to: 's2', kind: 'rests_on' }, { from: 's1', to: 's1' }, { from: 'x', to: 's1' }, { from: 's2', to: 's1', kind: 'repeats', reason: 'again', confidence: 0.7 }] })])
    const r = await proposeSectionDependencies({ meta, markdown: MD, now: 't' }, { client }, { callType: 'links', system: 'S', kinds: ['rests_on', 'repeats'], maxSectionChars: 5 })
    expect(r.status).toBe('proposed')
    expect(r.added.map((l) => `${l.from.id}>${l.to.id}:${l.kind}:${l.origin}`)).toEqual(['s2>s1:repeats:proposed'])
    expect(r.skipped).toEqual(['s1 -> s2: would make a circle', 's1: a section cannot depend on itself', 'x -> s1: names a section that does not exist'])
    expect(JSON.stringify(client.sent[0])).toContain('…')
  })

  it('gives the failed result and the reason when the model fails', async () => {
    const meta = { sections, links: [] as Link[] }
    const r = await proposeSectionDependencies({ meta, markdown: MD, now: 't' }, { client: new Scripted([new Error('down')]) }, { callType: 'links', system: 'S', kinds: ['rests_on', 'repeats'], maxSectionChars: 50 })
    expect(r).toMatchObject({ status: 'failed', reason: 'down', added: [] })
  })

  it('proposes source links only for factual claims and asks nothing without a passage', async () => {
    const meta = { sources: [{ id: 'src1', passage: 'text' }, { id: 'src2' }], claims: [{ id: 'k1', kind: 'factual', quote: 'q' }, { id: 'k2', kind: 'opinion', quote: 'o' }], links: [] as Link[] }
    const client = new Scripted([JSON.stringify({ claims: [{ claimId: 'k1', relation: 'supports', reason: 'same', confidence: 0.9 }, { claimId: 'k2' }] })])
    const r = await proposeSourceClaimLinks({ meta, sourceId: 'src1', now: 't' }, { client }, { callType: 'c', system: 'S' })
    expect(r.added[0]).toMatchObject({ kind: 'supported_by', reason: 'supports: same' })
    expect(r.skipped).toEqual(['claim "k2" does not exist'])
    const none = new Scripted([])
    expect((await proposeSourceClaimLinks({ meta, sourceId: 'src2', now: 't' }, { client: none }, { callType: 'c', system: 'S' })).status).toBe('proposed')
    expect(none.sent).toHaveLength(0)
  })

  it('resolves impact with the record rule and sends unlinked sections as an opening only for a long article', async () => {
    const meta = { sections, links: [] as Link[] }
    const client = new Scripted([JSON.stringify({ affected: [{ sectionId: 's2', reason: 'old' }, { sectionId: 'nope' }] })])
    const r = await resolveSectionImpact({ meta, markdown: MD, change: { kind: 'text_edited', sectionIds: ['s1'], summary: 'x' }, now: 't' }, { client }, {
      callType: 'impact', system: 'S', linkedKinds: ['rests_on', 'repeats'], openingChars: 3, fullTextBudget: 5,
      flagSection: (m, id) => ({ ok: true, meta: m, ...{ id } }),
    })
    expect(r.status).toBe('resolved')
    expect(r.flagged).toEqual([{ sectionId: 's2', reason: 'old' }])
    expect(r.skipped).toEqual(['affected section "nope" does not exist'])
    expect(client.sent[0]![1]!.content).toContain('…')
  })

  it('marks claims for recheck and flags the section only through the record rules', async () => {
    const meta = { claims: [{ id: 'k1', quote: 'q', sectionId: 's1' }], links: [{ id: 'l', kind: 'supported_by', origin: 'drawn', from: { type: 'claim', id: 'k1' }, to: { type: 'source', id: 'src' } }] as Link[], flagged: [] as string[], rechecked: [] as string[] }
    const client = new Scripted([JSON.stringify({ impacts: [{ claimId: 'k1', impact: 'likely_wrong', reason: 'conflicts' }] })])
    const r = await assessSourceImpact({ meta, sourceId: 'src', before: 'a', after: 'b' }, { client }, {
      callType: 'c', system: 'S',
      markRecheck: (m, id) => ({ ...m, rechecked: [...m.rechecked, id] }),
      flagSection: (m, id, reason) => ({ ...m, flagged: [...m.flagged, `${id}:${reason}`] }),
    })
    expect(r.status).toBe('assessed')
    expect(r.meta.rechecked).toEqual(['k1'])
    expect(r.meta.flagged).toEqual(['s1:A source changed: conflicts'])
  })

  it('keeps only the ideas the record accepts, up to the maximum', async () => {
    const meta = { sections, sources: [], ideas: [] as { text: string; state: string }[] }
    const client = new Scripted([JSON.stringify({ ideas: [{ text: 'one', sectionId: 's1' }, { text: '' }, { text: 'two', sectionId: 'zz' }, { text: 'three' }] })])
    const r = await suggestNewIdeas<typeof meta, string>({ meta, markdown: MD, now: 't' }, { client, model: 'm' }, {
      callType: 'ideas', system: 'S', max: 3, styleGuide: () => undefined,
      addIdea: (m, idea) => (idea.text ? { ok: true, meta: { ...m, ideas: [...m.ideas, { text: idea.text, state: 'open' }] }, idea: `${idea.text}@${idea.sectionId ?? '-'}/${idea.model}` } : { ok: false }),
    })
    expect(r.added).toEqual(['one@s1/m', 'two@-/m'])
  })

  it('groups the issues in the fixed order and cuts a record to a range', () => {
    const meta: IssueMeta & { corrections: unknown[] } = {
      suggestions: [{ id: 'u1', state: 'pending', span: { start: 0, end: 3, quote: 'abc' }, replacement: 'x' }, { id: 'u2', state: 'stale', span: { start: 12, end: 14, quote: 'mn' }, replacement: 'y' }],
      comments: [{ id: 'c1', text: 'hmm', state: 'open', conflictsWith: ['c2'] }, { id: 'c2', text: 'ok', state: 'open', conflictsWith: [], span: { start: 0, end: 2 } }],
      claims: [{ id: 'k1', quote: 'abc', position: 0 }],
      sections: [{ id: 's1', heading: '', span: { start: 0, end: 10 }, review: { state: 'needs_review', reason: 'r' } }],
      links: [{ id: 'l1', kind: 'supported_by', origin: 'proposed', from: { type: 'claim', id: 'k1' }, to: { type: 'source', id: 'src' } }],
      corrections: [1],
    }
    const titles = { suggestions: 'S', comments: 'C', checkable: 'K', unsupported: 'U', sections: 'R', links: 'L', stale: 'T' }
    const rules = { checkable: () => [] as { id: string; quote: string }[], unsupported: () => [{ id: 'k1', quote: 'abc' }], unsupportedDetail: () => 'no source', titles }
    expect(collectIssueBatches(meta, rules).map((b) => `${b.category}:${b.items.length}/${b.needsYourChoice?.length ?? 0}`)).toEqual(['suggestions:1/0', 'comments:1/1', 'unsupported:1/0', 'sections:1/0', 'links:1/0', 'stale:1/0'])
    const cut = recordInRange(meta, { start: 0, end: 5 })
    expect(cut.suggestions.map((s) => s.id)).toEqual(['u1'])
    expect(cut.comments.map((c) => c.id)).toEqual(['c2'])
    expect(cut.corrections).toEqual([])
  })
})
