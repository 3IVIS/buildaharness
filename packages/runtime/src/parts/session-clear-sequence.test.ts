import { describe, expect, it } from 'vitest'
import { clearSessionSequence, type SessionClearPorts } from './session-clear-sequence'

function make(over: Partial<SessionClearPorts> = {}, flags = { digest: true, reviewer: true, consolidate: true }) {
  const log: string[] = []
  const ports: SessionClearPorts = {
    forgetSources: () => log.push('forget'),
    digestOn: () => flags.digest,
    endSession: async () => { log.push('end session') },
    endDigestConversation: async () => { log.push('end digest') },
    reviewerOn: () => flags.reviewer,
    abortReview: () => log.push('abort review'),
    reviewNow: async () => { log.push('review') },
    resetReviewTrigger: () => log.push('reset trigger'),
    clearSession: async () => { log.push('clear') },
    consolidateOn: () => flags.consolidate,
    consolidate: async () => { log.push('consolidate') },
    ...over,
  }
  return { ports, log }
}

describe('clearSessionSequence', () => {
  it('runs every step in order with all switches on', async () => {
    const { ports, log } = make()
    await clearSessionSequence(ports)
    await Promise.resolve()
    expect(log).toEqual(['forget', 'end session', 'end digest', 'abort review', 'review', 'reset trigger', 'clear', 'consolidate'])
  })
  it('skips the steps whose switch is off', async () => {
    const { ports, log } = make({}, { digest: false, reviewer: false, consolidate: false })
    await clearSessionSequence(ports)
    expect(log).toEqual(['forget', 'reset trigger', 'clear'])
  })
  it('closes the digest conversation even when ending the session fails, and goes no further', async () => {
    const { ports, log } = make({ endSession: async () => { throw new Error('digest failed') } })
    await expect(clearSessionSequence(ports)).rejects.toThrow('digest failed')
    expect(log).toEqual(['forget', 'end digest'])
  })
  it('does not await the consolidation and swallows its failure', async () => {
    const { ports } = make({ consolidate: () => new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 5)) })
    await expect(clearSessionSequence(ports)).resolves.toBeUndefined()
    await new Promise((r) => setTimeout(r, 15))
  })
})
