import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { createCodeSteps } from './code-steps'

describe('what changed since the last run', () => {
  it('keeps the earlier text and says which sentences differ', async () => {
    const seen = new InMemoryAdapter()
    const run = (runId: string, text: string) =>
      createCodeSteps({ seen, runId, scope: 's' }).changedSince.run({ input: { text } }, { key: 'k' }, new AbortController().signal)
    await run('1', 'Desk lamp. Price: 49 EUR.')
    expect(await run('2', 'Desk lamp. Price: 42 EUR.')).toMatchObject({ yes: true, diff: '- Price: 49 EUR.\n+ Price: 42 EUR.', before: 'Desk lamp. Price: 49 EUR.' })
    // carried on after a crash, it still compares with the same earlier text
    expect(await run('2', 'Desk lamp. Price: 42 EUR.')).toMatchObject({ before: 'Desk lamp. Price: 49 EUR.' })
  })
})
