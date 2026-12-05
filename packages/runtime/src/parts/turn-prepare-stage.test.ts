import { describe, expect, it } from 'vitest'
import { runPrepareStage, type PrepareStagePorts } from './turn-prepare-stage'

function make(memoryOff: boolean) {
  const log: string[] = []
  const ports: PrepareStagePorts<string[], string[], string[]> = {
    writerBlock: async () => { log.push('writer'); return '[w]' },
    loadTranscript: async () => { log.push('transcript'); return ['t'] },
    loadFacts: async () => { log.push('facts'); return { facts: ['f'], factsBlock: '[f]', knownFactKeys: ['k'] } },
    remindersBlock: async () => { log.push('reminders'); return '[r]' },
    recallBlock: async () => { log.push('recall'); return '[c]' },
    memoryOff: async () => { log.push('memory'); return memoryOff },
    memoryState: { off: '[off]', on: '[on]' },
    compose: (b) => `${b.facts}${b.recall}${b.reminders}${b.memoryState}${b.writer}`,
  }
  return { ports, log }
}

describe('runPrepareStage', () => {
  it('reads in a fixed order and builds the prompt from the blocks', async () => {
    const { ports, log } = make(false)
    expect(await runPrepareStage(ports)).toEqual({ transcript: ['t'], facts: ['f'], knownFactKeys: ['k'], recallBlock: '[c]', systemPrompt: '[f][c][r][on][w]' })
    expect(log).toEqual(['writer', 'transcript', 'facts', 'reminders', 'recall', 'memory'])
  })
  it('states memory off when writes are off', async () => {
    expect((await runPrepareStage(make(true).ports)).systemPrompt).toBe('[f][c][r][off][w]')
  })
})
