import { describe, expect, it } from 'vitest'
import { runTextUpdate, type TextUpdatePorts } from './text-update-order'

type B = { md: string; meta: string; snaps: string }
interface O { log: string[]; bundle?: B; resolution?: string }

function make(changed: string[], log: string[], saved: B[]): TextUpdatePorts<B, string, string, string, O, string> {
  return {
    reconcile: () => ({ sections: ['s'], removedHeadings: ['gone'], changedSectionIds: changed }),
    refreshStructure: (_b, _s, _m, c) => `structure(${c.join(',')})`,
    followClaims: (meta, _m, drop) => `${meta}+follow(${drop})`,
    snapshotsFor: () => 'snaps',
    build: (_b, md, meta, snaps) => ({ md, meta, snaps }),
    save: async (b) => void (saved.push(b), log.push('save')),
    startOutcome: (bundle, c, r) => ({ log: [`start:${c.length}:${r.join()}`], bundle }),
    extractAndCheck: async (meta, _m, o) => (o.log.push('extract'), `${meta}+extract`),
    resolve: async (_b, meta) => ({ resolution: 'resolved', meta: `${meta}+resolve` }),
    finishOutcome: (o, bundle, resolution) => void ((o.bundle = bundle), (o.resolution = resolution)),
  }
}

const before: B = { md: 'old', meta: 'm', snaps: '' }

describe('text update flow', () => {
  it('saves the structure, then analyses and saves again', async () => {
    const log: string[] = []
    const saved: B[] = []
    const out = await runTextUpdate(before, 'new', {}, make(['a'], log, saved))
    expect(log).toEqual(['save', 'save'])
    expect(saved[0]!.meta).toBe('structure(a)+follow(false)')
    expect(saved[1]!.meta).toBe('structure(a)+follow(false)+extract+resolve')
    expect(out.log).toEqual(['start:1:gone', 'extract'])
    expect(out.resolution).toBe('resolved')
    expect(out.bundle).toBe(saved[1])
  })

  it('does not analyse when analysis is off, and drops gone claims then', async () => {
    const log: string[] = []
    const saved: B[] = []
    const out = await runTextUpdate(before, 'new', { analyze: false }, make(['a'], log, saved))
    expect(log).toEqual(['save'])
    expect(saved[0]!.meta).toContain('follow(true)')
    expect(out.resolution).toBeUndefined()
  })

  it('does not analyse when no section changed', async () => {
    const log: string[] = []
    await runTextUpdate(before, 'new', {}, make([], log, []))
    expect(log).toEqual(['save'])
  })
})
