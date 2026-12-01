import { describe, expect, it } from 'vitest'
import { ACTIVITY_KEY, createActivityLog } from './write-activity.js'

describe('Write\'s activity records', () => {
  it('reads records stored earlier under Write\'s key and adds to them', async () => {
    const stored = { at: '2026-10-22T10:00:00.000Z', kind: 'edit', outcome: 'done', ms: 5000, usd: 0.01, calls: 1 }
    const data = new Map<string, unknown>([['writer:activity', [stored, { nonsense: true }]]])
    const log = createActivityLog({ getSetting: async (k) => data.get(k), setSetting: async (k, v) => { data.set(k, v) } }, ACTIVITY_KEY)
    expect(await log.read()).toEqual([stored])
    await log.record({ ...stored, kind: 'verify', outcome: 'stopped' })
    expect((data.get('writer:activity') as { kind: string }[]).map((r) => r.kind)).toEqual(['edit', 'verify'])
  })
})
