// The article operations that are declared as data (packages/aielia/design/write-ops.app.json, generated into _article-ops-generated.ts) against the
// table they replaced: the same eight entries as they were written by hand in article-service.ts (declaredOp over a DECLARED_OPS record), run on the
// same scripted cases. Every case must save the same record, give the same result or throw the same message.
import { describe, expect, it } from 'vitest'
import { createRecordOps, declaredOp, type DeclaredRecordOp } from '@buildaharness/runtime'
import { recordOpsTable } from './_article-ops-generated.js'
import { createArticleMeta } from './article-model.js'
import type { Snapshot } from './article-rules.js'
import type { ArticleBundle } from './article-folder.js'

// The hand-written table as it stood before the switch (copied; do not tidy).
const DECLARED_OPS: Record<string, DeclaredRecordOp> = {
  setCommentState: { kind: 'patch_item', list: ['meta', 'comments'], set: { state: { arg: 1 } }, missing: 'No comment {id}.' },
  setScratchpad: { kind: 'set_field', path: ['meta', 'scratchpad'], arg: 0 },
  setSectionPurpose: { kind: 'patch_item', list: ['meta', 'sections'], set: { purpose: { arg: 1, blankIsUndefined: true } }, missing: 'No section {id}.' },
  deleteComment: { kind: 'remove_item', list: ['meta', 'comments'], refs: 'conflictsWith' },
  deleteIdea: { kind: 'remove_item', list: ['meta', 'ideas'] },
  confirmClaim: { kind: 'patch_item', list: ['meta', 'claims'], missing: 'No claim {id}.', set: { confirmed: { value: true }, needsRecheck: { value: undefined }, kind: { arg: 1, orItem: 'kind' }, author: { mapItem: 'author', map: { model: 'mixed' } } } },
  setLookup: { kind: 'patch_item', list: ['meta', 'claims'], set: { lookup: { object: { at: { now: true }, claimText: { item: 'quote' }, outcome: { arg: 1 }, tried: { arg: 2 } } } } },
  getVersion: { kind: 'pick_index', list: ['snapshots'], missing: 'No version {index}.' },
}

const NOW = '2026-12-10T09:00:00.000Z'
const now = (): string => NOW

const handWritten = (): Record<string, (b: ArticleBundle, ...a: never[]) => unknown> => ({
  setCommentState: declaredOp<ArticleBundle>(DECLARED_OPS.setCommentState!),
  setScratchpad: declaredOp<ArticleBundle>(DECLARED_OPS.setScratchpad!),
  setSectionPurpose: declaredOp<ArticleBundle>(DECLARED_OPS.setSectionPurpose!),
  deleteComment: declaredOp<ArticleBundle>(DECLARED_OPS.deleteComment!),
  deleteIdea: declaredOp<ArticleBundle>(DECLARED_OPS.deleteIdea!),
  confirmClaim: declaredOp<ArticleBundle>(DECLARED_OPS.confirmClaim!),
  setLookup: declaredOp<ArticleBundle>(DECLARED_OPS.setLookup!, { now }),
  getVersion: declaredOp<ArticleBundle>(DECLARED_OPS.getVersion!),
})

function bundle(): ArticleBundle {
  const meta = createArticleMeta('a1', 'A title') as unknown as Record<string, unknown>
  Object.assign(meta, {
    scratchpad: 'old notes',
    sections: [{ id: 's1', heading: 'One', purpose: 'first' }, { id: 's2', heading: 'Two' }],
    comments: [
      { id: 'c1', text: 'one', state: 'open', conflictsWith: ['c2'] },
      { id: 'c2', text: 'two', state: 'open', conflictsWith: ['c1', 'c3'] },
      { id: 'c3', text: 'three', state: 'addressed', conflictsWith: [] },
    ],
    ideas: [{ id: 'i1', text: 'a' }, { id: 'i2', text: 'b' }],
    claims: [
      { id: 'k1', quote: 'The sky is blue', kind: 'opinion', author: 'model', needsRecheck: true, confirmed: false },
      { id: 'k2', quote: 'Water is wet', kind: 'factual', author: 'writer', needsRecheck: false },
      { id: 'k3', quote: 'Odd author', kind: 'framing', author: 'someone' },
    ],
  })
  const snap = (label: string, kind: 'checkpoint' | 'published') => ({ kind, label, at: NOW, markdown: `# ${label}`, meta: meta as never, readiness: {} }) as unknown as Snapshot
  return { markdown: '# Body', meta: meta as never, snapshots: [snap('v1', 'checkpoint'), snap('v2', 'published')] } as ArticleBundle
}

type Observed = { saved?: unknown; result?: unknown; threw?: string }

async function observe(table: Record<string, (b: ArticleBundle, ...a: never[]) => unknown>, name: string, args: unknown[]): Promise<Observed> {
  let saved: unknown
  const ops = createRecordOps<ArticleBundle, Record<string, (b: ArticleBundle, ...a: never[]) => never>>(
    { get: async () => bundle(), save: async (_id, record) => void (saved = record) },
    table as never,
  ) as unknown as Record<string, (id: string, ...a: unknown[]) => Promise<unknown>>
  try {
    const result = await ops[name]!('a1', ...args)
    return { saved, result }
  } catch (e) {
    return { threw: (e as Error).message }
  }
}

const CASES: [string, unknown[]][] = [
  ['setCommentState', ['c1', 'addressed']],
  ['setCommentState', ['c3', 'dismissed']],
  ['setCommentState', ['nope', 'open']],
  ['setScratchpad', ['new notes']],
  ['setScratchpad', ['']],
  ['setSectionPurpose', ['s2', 'Opens the story']],
  ['setSectionPurpose', ['s1', '   ']],
  ['setSectionPurpose', ['s1', '']],
  ['setSectionPurpose', ['zz', 'x']],
  ['deleteComment', ['c1']],
  ['deleteComment', ['c2']],
  ['deleteComment', ['missing']],
  ['deleteIdea', ['i1']],
  ['deleteIdea', ['unknown']],
  ['confirmClaim', ['k1']],
  ['confirmClaim', ['k1', 'factual']],
  ['confirmClaim', ['k2', 'framing']],
  ['confirmClaim', ['k3']],
  ['confirmClaim', ['none']],
  ['setLookup', ['k1', 'no_results', ['https://a.example', 'https://b.example']]],
  ['setLookup', ['k2', 'unavailable', []]],
  ['setLookup', ['absent', 'none_supported', ['x']]],
  ['getVersion', [0]],
  ['getVersion', [1]],
  ['getVersion', [2]],
  ['getVersion', [-1]],
]

describe('declared article operations: generated table against the hand-written one', () => {
  const generated = recordOpsTable<ArticleBundle, Snapshot>({ now }) as unknown as Record<string, (b: ArticleBundle, ...a: never[]) => unknown>
  it('declares the same operations', () => {
    expect(Object.keys(generated)).toEqual(expect.arrayContaining(Object.keys(handWritten())))
  })
  for (const [name, args] of CASES) {
    it(`${name}(${JSON.stringify(args)}) saves, gives or throws the same`, async () => {
      const expected = await observe(handWritten(), name, args)
      const actual = await observe(generated, name, args)
      expect(actual).toEqual(expected)
      // The outcome is a real one: something saved, something given or a message thrown.
      expect(expected.saved !== undefined || expected.result !== undefined || expected.threw !== undefined).toBe(true)
    })
  }
  it('keeps undefined (not null) where the hand-written entry left a field unset', async () => {
    const out = (await observe(generated, 'confirmClaim', ['k1'])).saved as ArticleBundle
    const claim = out.meta.claims.find((c) => c.id === 'k1')!
    expect('needsRecheck' in claim && claim.needsRecheck === undefined).toBe(true)
    expect(JSON.parse(JSON.stringify(claim))).not.toHaveProperty('needsRecheck')
  })
})
