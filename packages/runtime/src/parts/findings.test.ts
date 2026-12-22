import { describe, expect, it } from 'vitest'
import type { ILLMClient } from '../llm-client'
import { InMemoryAdapter } from '../memory/in-memory'
import { adapterLogStore, createChangeLog } from './change-log'
import { createOperationBatch } from './operation-batch'
import { createFindingDismissals, findingBatches, findingKey, gatherFindings, readFindings, renderIssueLines, type Finding, type FindingReadRules } from './issue-batches'
import { defineJudge } from './judge'

// A neutral example: house plants that need water or light.
interface Plant { id: string; litres: number }
type Op = { op: 'water'; id: string; litres: number }

const severities = ['urgent', 'soon', 'idea']
const plants: Plant[] = [{ id: 'fern', litres: 0 }, { id: 'cactus', litres: 1 }]
const basisOf = (id: string): string => String(plants.find((p) => p.id === id)?.litres)

const readOp = (raw: unknown): Op | undefined => {
  const o = raw as Op
  return o?.op === 'water' && typeof o.id === 'string' && typeof o.litres === 'number' ? o : undefined
}
const rules: FindingReadRules<Op> = { itemIds: ['fern', 'cactus'], kinds: ['dry', 'light'], severities, basisOf, readOp }

const good = { itemId: 'fern', kind: 'dry', severity: 'urgent', reason: 'No water.', ops: [{ op: 'water', id: 'fern', litres: 2 }] }

function reviewer(reply: string) {
  const client = { async callChat() { return { content: reply } }, async callChatStructured() { return { content: reply } } } as unknown as ILLMClient
  const judge = defineJudge<Plant[], Finding<Op>[] | null>({
    marker: 'looks after plants',
    system: 'You are someone who looks after plants.',
    schema: { type: 'object' },
    input: (items) => ({ items }),
    read: (parsed) => readFindings(parsed, rules),
    unusable: { failOpen: () => null },
  })
  return () => judge(plants, { client })
}

const codeFinding: Finding<Op> = { itemId: 'cactus', kind: 'light', source: 'code', severity: 'soon', reason: 'In the dark.' }

describe('findings', () => {
  it('reads a review, leaving out what names nothing known', () => {
    const read = readFindings({ findings: [good, { ...good, itemId: 'ivy' }, { ...good, kind: 'ugly' }, { ...good, severity: 'now' }, { ...good, reason: ' ' }, null] }, rules)
    expect(read).toEqual([{ ...good, source: 'model', basis: '0' }])
    expect(readFindings({ findings: [] }, rules)).toEqual([])
    expect(readFindings({ findings: [{ ...good, itemId: 'ivy' }] }, rules)).toBeUndefined()
    expect(readFindings({ plants: [] }, rules)).toBeUndefined()
  })

  it('offers no half of a fix, and no operations the app cannot read', () => {
    const half = { ...good, ops: [...good.ops, { op: 'sing' }] }
    expect(readFindings({ findings: [half] }, rules)![0].ops).toBeUndefined()
    expect(readFindings({ findings: [good] }, { ...rules, readOp: undefined })![0].ops).toBeUndefined()
  })

  it('puts code checks and review together, most severe first', async () => {
    const result = await gatherFindings({ code: [codeFinding], review: reviewer(JSON.stringify({ findings: [good] })), severities })
    expect(result.reviewFailed).toBe(false)
    expect(result.findings.map((f) => f.itemId)).toEqual(['fern', 'cactus'])
  })

  it('keeps the code findings and says so when the review fails', async () => {
    expect(await gatherFindings({ code: [codeFinding], review: reviewer('no idea'), severities })).toEqual({ findings: [codeFinding], reviewFailed: true })
    const throws = async () => { throw new Error('offline') }
    expect(await gatherFindings({ code: [codeFinding], review: throws, severities })).toEqual({ findings: [codeFinding], reviewFailed: true })
    expect((await gatherFindings({ code: [codeFinding], severities })).reviewFailed).toBe(false)
  })

  it('remembers a dismissal until the item changes, whatever the wording', async () => {
    let saved: readonly string[] = []
    const dismissals = createFindingDismissals({ read: async () => saved, write: async (keys) => { saved = keys } })
    const fern: Finding = { itemId: 'fern', kind: 'dry', source: 'model', severity: 'urgent', reason: 'No water.', basis: '0' }
    await Promise.all([dismissals.dismiss(fern), dismissals.dismiss(codeFinding)])
    expect(saved).toHaveLength(2)
    const again = { ...fern, reason: 'Bone dry.' }
    const changed = { ...fern, basis: '1' }
    const other = { ...fern, about: 'saucer' }
    expect(await dismissals.split([again, changed, other])).toEqual({ open: [changed, other], dismissed: [again], unreadable: false })
    await dismissals.restore(fern)
    expect((await dismissals.split([again])).open).toEqual([again])
    expect(findingKey(fern)).not.toBe(findingKey(changed))
  })

  it('hides nothing when the dismissals cannot be read', async () => {
    const dismissals = createFindingDismissals({ read: async () => { throw new Error('gone') }, write: async () => {} })
    expect(await dismissals.split([codeFinding])).toEqual({ open: [codeFinding], dismissed: [], unreadable: true })
    await expect(dismissals.dismiss(codeFinding)).rejects.toThrow('gone')
  })

  it('says the findings as batches by severity', () => {
    const batches = findingBatches([codeFinding, { ...codeFinding, itemId: 'fern', severity: 'urgent', reason: 'No water.' }], {
      severities, title: (s) => s.toUpperCase(), label: (f) => f.itemId,
    })
    expect(renderIssueLines(batches, '')).toBe('URGENT (1):\n- fern — No water.\nSOON (1):\n- cactus — In the dark.')
    expect(findingBatches([], { severities, title: String, label: String })).toEqual([])
  })

  it('leaves the fix to an operation batch, which changes nothing until applied', async () => {
    const stored = new Map(plants.map((p) => [p.id, { ...p }]))
    const log = createChangeLog<Plant>({
      subject: {
        same: (a, b) => a?.litres === b?.litres,
        read: async (id) => stored.get(id) ?? null,
        write: async (changes) =>
          changes.map(({ id, to }) => {
            if (to === null) stored.delete(id)
            else stored.set(id, to)
            return { id }
          }),
      },
      kind: 'plant',
      store: adapterLogStore(new InMemoryAdapter(), { prefix: 'log:', retain: 10 }),
    })
    const batch = createOperationBatch<Plant, Op>({
      log,
      read: async () => ({ items: [...stored].map(([id, state]) => ({ id, state })) }),
      rules: { apply: (draft, op) => { const p = draft.get(op.id); if (!p) return 'no such plant'; draft.set(op.id, { ...p, litres: op.litres }) } },
    })
    const [finding] = readFindings({ findings: [good] }, rules)!
    const preview = await batch.preview(finding.ops!)
    expect(stored.get('fern')!.litres).toBe(0)
    expect((await batch.apply(preview, { label: 'water' })).status).toBe('applied')
    expect(stored.get('fern')!.litres).toBe(2)
  })
})
