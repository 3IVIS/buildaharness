// The get-compute-save operations that moved from article-service.ts to functions of an app module (article-op-functions.ts, named by the
// design's record_ops) against the table as it was written by hand before (article-ops-before.fixture.ts), on the same scripted cases. Every case must
// save the same record, give the same result or throw the same message.
import { describe, expect, it } from 'vitest'
import { recordOpsTable } from './_article-ops-generated.js'
import { createArticleMeta } from './article-model.js'
import type { Snapshot } from './article-rules.js'
import type { ArticleBundle } from './article-folder.js'
import { createMemoryArticleStore } from './article-service.js'
import { oldArticleOps } from './article-ops-before.fixture.js'

const NOW = '2026-12-10T09:00:00.000Z'
const now = (): string => NOW
type Table = Record<string, (b: ArticleBundle, ...a: never[]) => unknown>

function bundle(): ArticleBundle {
  const meta = createArticleMeta('a1', 'A title') as unknown as Record<string, unknown>
  const md = '# One\n\nThe sky is blue. Water is wet.\n\n# Two\n\nSecond part here.\n'
  Object.assign(meta, {
    scratchpad: 'old notes',
    sections: [
      { id: 's1', heading: 'One', level: 1, order: 0, span: { start: 0, end: 38 }, review: { state: 'needs_review', reason: 'changed' } },
      { id: 's2', heading: 'Two', level: 1, order: 1, span: { start: 38, end: md.length }, review: { state: 'clean' } },
    ],
    claims: [
      { id: 'k1', sectionId: 's1', quote: 'The sky is blue.', position: 7, kind: 'factual', author: 'model', authorAt: NOW, confirmed: false, sourceStatus: 'attached' },
      { id: 'k2', sectionId: 's1', quote: 'Water is wet.', position: 24, kind: 'factual', author: 'writer', authorAt: NOW, confirmed: true, sourceStatus: 'none' },
    ],
    sources: [
      { id: 'src1', kind: 'web', address: 'https://a.example', passage: 'p1', trust: 'normal', freshness: 'current', fingerprint: 'f1' },
      { id: 'src2', kind: 'web', address: 'https://b.example', passage: 'p2', fetchedPassage: 'new text', trust: 'normal', freshness: 'changed', fingerprint: 'f2' },
    ],
    links: [
      { id: 'lk1', from: { type: 'claim', id: 'k1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'proposed', at: NOW },
      { id: 'lk2', from: { type: 'section', id: 's2' }, to: { type: 'section', id: 's1' }, kind: 'rests_on', origin: 'drawn', at: NOW },
    ],
    comments: [
      { id: 'c1', articleId: 'a1', text: 'one', state: 'open', conflictsWith: [], origin: 'writer', capturedAt: NOW },
      { id: 'c2', articleId: 'a1', text: 'two', state: 'open', conflictsWith: [], origin: 'reviewer', capturedAt: NOW, decision: 'keep' },
    ],
    corrections: [{ id: 'x1', articleId: 'a1', note: 'right', capturedAt: NOW }],
    suggestions: [
      { id: 'sg1', span: { start: 7, end: 23, quote: 'The sky is blue.' }, replacement: 'The sky is grey.', reason: 'r', proposedBy: 'assistant', state: 'pending', createdAt: NOW },
      { id: 'sg2', span: { start: 24, end: 37, quote: 'Water is wet.' }, replacement: 'Water is dry.', reason: 'r', proposedBy: 'writer', state: 'rejected', createdAt: NOW },
    ],
    ideas: [
      { id: 'i1', text: 'idea one', origin: 'writer', state: 'open', createdAt: NOW },
      { id: 'i2', text: 'idea two', origin: 'assistant', state: 'open', createdAt: NOW, sectionId: 's1' },
    ],
  })
  const snap = (label: string, kind: 'checkpoint' | 'published', text: string) => ({ kind, label, at: NOW, markdown: text, meta: JSON.parse(JSON.stringify(meta)) as never, readiness: { total: 0 } }) as unknown as Snapshot
  return { markdown: md, meta: meta as never, snapshots: [snap('v1', 'checkpoint', '# One\n\nOld text.\n'), snap('v2', 'published', md)] } as ArticleBundle
}

const CASES: [string, unknown[]][] = [
  ['setReview', ['s1', 'clean']], ['setReview', ['s1', 'held']], ['setReview', ['nope', 'clean']],
  ['addDependency', ['s1', 's2', 'rests_on']], ['addDependency', ['s1', 's1', 'rests_on']], ['addDependency', ['s1', 'zz', 'repeats']], ['addDependency', ['s2', 's1', 'rests_on']], ['addDependency', ['s1', 's2', 'repeats']],
  ['confirmDependency', ['lk1']], ['confirmDependency', ['zz']], ['removeDependency', ['lk2']], ['removeDependency', ['zz']],
  ['attachSourceToText', [{ start: 7, end: 22 }, 'src2']], ['attachSourceToText', [{ start: 30, end: 31 }, 'src1']], ['attachSourceToText', [{ start: 7, end: 22 }, 'nope']], ['attachSourceToText', [{ start: 1000, end: 1001 }, 'src1']],
  ['detachSource', ['k1', 'src1']], ['detachSource', ['k1', 'src2']], ['detachSource', ['k2', 'src1']],
  ['addIdea', [{ text: 'new idea' }]], ['addIdea', [{ text: '' }]], ['addIdea', [{ text: 'by model', origin: 'assistant', model: 'm1', sectionId: 's2' }]], ['addIdea', [{ text: 'bad section', sectionId: 'zz' }]],
  ['updateIdea', ['i1', { text: 'changed' }]], ['updateIdea', ['i1', { state: 'dropped' }]], ['updateIdea', ['i2', { sectionId: null, state: 'used' }]], ['updateIdea', ['zz', { text: 'x' }]], ['updateIdea', ['i1', { text: '   ' }]],
  ['appendToScratchpad', ['  ']], ['appendToScratchpad', ['more notes']],
  ['setBrief', [{ audience: 'readers', tone: 'plain' }]], ['setBrief', [{}]],
  ['addComment', [{ start: 7, end: 22 }, 'check this']], ['addComment', [{ start: 7, end: 22 }, '  ']], ['addComment', [{ start: 500, end: 600 }, 'nowhere']],
  ['editComment', ['c1', { text: ' reworded ', decision: ' yes ' }]], ['editComment', ['c1', { text: '  ' }]], ['editComment', ['c2', { decision: '' }]], ['editComment', ['zz', { text: 'x' }]],
  ['editCorrection', ['x1', { note: ' new note ', supersedes: 'x0' }]], ['editCorrection', ['x1', { note: '' }]], ['editCorrection', ['zz', { note: 'x' }]],
  ['editSource', ['src1', { address: ' https://c.example ', note: ' a note ', passage: 'changed passage' }]], ['editSource', ['src1', { address: '  ', note: '' }]], ['editSource', ['src2', { passage: 'p2' }]], ['editSource', ['zz', {}]],
  ['renameVersion', [0, ' Renamed ']], ['renameVersion', [0, '   ']], ['renameVersion', [1, 'x']], ['renameVersion', [9, 'x']],
  ['editSuggestion', ['sg1', 'a better line']], ['editSuggestion', ['sg2', 'x']], ['editSuggestion', ['zz', 'x']],
  ['rejectSuggestionById', ['sg1']], ['rejectSuggestionById', ['sg2']], ['rejectSuggestionById', ['zz']],
  ['attachSource', ['k2', 'src1']], ['attachSource', ['k1', 'src1']], ['attachSource', ['k1', 'src2']], ['attachSource', ['zz', 'src1']], ['attachSource', ['k1', 'zz']],
  ['acceptSourceChange', ['src2']], ['acceptSourceChange', ['src1']], ['acceptSourceChange', ['zz']],
  ['history', []], ['changeSinceLastVersion', []], ['compareWithCurrent', [0]], ['compareWithCurrent', [1]], ['compareWithCurrent', [9]],
  ['stageRestore', [0]], ['stageRestore', [1]], ['stageRestore', [9]],
  ['addSource', [{ kind: 'say_so', passage: 'told me' }]], ['addSource', [{ kind: 'web', address: 'https://github.com/o/r/blob/main/a.ts#L10-L20' }]], ['addSource', [{ kind: 'web', address: 'https://c.example', note: 'n' }]], ['addSource', [{ kind: 'upload', passage: 'a\nb\nc', lines: { from: 2, to: 3 } }]],
  ['attachProposed', ['k2', 'src1', 'A page']], ['attachProposed', ['k2', 'src2', '']], ['attachProposed', ['k1', 'src2', 'x'.repeat(200)]],
  ['dropFoundSources', ['k1', ['src1']]], ['dropFoundSources', ['k2', ['src2']]], ['dropFoundSources', ['k1', []]],
  ['saveVersion', []], ['saveVersion', ['  a label  ']], ['saveVersion', ['   ']],
  ['publish', []], ['publish', ['Release']],
]

type Observed = { saved?: unknown; result?: unknown; threw?: string }
async function observe(table: Table, name: string, args: unknown[]): Promise<Observed> {
  try {
    const out = (await (table[name] as unknown as (b: ArticleBundle, ...a: unknown[]) => unknown)(bundle(), ...args)) as { save?: unknown; result?: unknown }
    return { saved: out.save, result: out.result }
  } catch (e) {
    return { threw: (e as Error).message }
  }
}

describe('moved article operations: functions of the app module against the table written by hand before', () => {
  const store = createMemoryArticleStore()
  const before = oldArticleOps({ store, opts: { store } as never, now, newId: () => 'id', checker: () => undefined, writer: () => undefined, restoreNeedsApproval: async () => false }) as unknown as Table
  const after = recordOpsTable<ArticleBundle, Snapshot>({ now }) as unknown as Table
  const moved = [...new Set(CASES.map(([n]) => n))]
  it('covers every operation that moved', () => {
    const kept = ['proposeLinksForSource', 'suggestIdeas', 'useProfile', 'restore', 'checkClaim', 'settleClaim']
    expect(Object.keys(before).filter((n) => !kept.includes(n)).sort()).toEqual(moved.sort())
    for (const n of moved) expect(typeof after[n]).toBe('function')
  })
  for (const [name, args] of CASES) {
    it(`${name}(${JSON.stringify(args)}) saves, gives or throws the same`, async () => {
      const expected = await observe(before, name, args)
      const actual = await observe(after, name, args)
      expect(actual).toEqual(expected)
      expect(expected.saved !== undefined || expected.result !== undefined || expected.threw !== undefined || name === 'attachSource' || name === 'appendToScratchpad').toBe(true)
    })
  }
})
