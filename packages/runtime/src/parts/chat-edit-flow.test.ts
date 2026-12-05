import { describe, expect, it } from 'vitest'
import { runChatEdit } from './chat-edit-flow'

const run = (over: Record<string, unknown> = {}) => {
  const log: string[] = []
  const r = runChatEdit<string, string>('Saved as', {
    saveVersion: async (l) => void log.push(`save:${l}`), ask: async () => { log.push('ask'); return 'ok' }, failed: (a) => (a === 'bad' ? 'FAILED' : undefined),
    apply: async (a) => { log.push(`apply:${a}`); return 'done' }, onStage: (s, d) => log.push(`stage:${s}${d ? `:${d}` : ''}`), ...over,
  })
  return { r, log }
}

describe('chat edit flow', () => {
  it('saves first, asks, then applies', async () => {
    const { r, log } = run()
    expect(await r).toBe('done')
    expect(log).toEqual(['save:Saved as', 'stage:asking', 'ask', 'stage:applying', 'apply:ok'])
  })
  it('ends with the failed result and applies nothing', async () => {
    const { r, log } = run({ ask: async () => 'bad' })
    expect(await r).toBe('FAILED')
    expect(log).toEqual(['save:Saved as', 'stage:asking'])
  })
  it('says a note at the applying stage', async () => {
    const { r, log } = run({ applyingNote: (a: string) => `${a}!` })
    await r
    expect(log).toContain('stage:applying:ok!')
  })
  it('drops the answer when stopped', async () => {
    const { r, log } = run({ afterAsk: () => { throw new Error('stopped') } })
    await expect(r).rejects.toThrow('stopped')
    expect(log).not.toContain('apply:ok')
  })
})
