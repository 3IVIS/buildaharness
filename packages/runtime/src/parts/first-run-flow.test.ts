import { describe, expect, it } from 'vitest'
import { firstRunAnswer, firstRunKeyTested, firstRunStart, runFirstRun, type FirstRunOptions, type FirstRunState } from './first-run-flow'

const options: FirstRunOptions = {
  providers: [
    { id: 'a', name: 'Alpha', blurb: 'first', keyPrefix: 'ak-', steps: ['one', 'two'], rule: { prefix: 'ak-', wrongMessage: 'must start with ak-' } },
    { id: 'b', name: 'Beta', blurb: 'second', keyPrefix: 'bk-', steps: ['x'], guide: { label: 'beta.test/guide' }, safety: { title: 'Limit', urlLabel: 'beta.test/limit', steps: ['cap it'] }, rule: { prefix: 'bk-', wrongMessage: 'must start with bk-' } },
  ],
  copy: { appName: 'App', welcome: ['Hi'], skipped: ['skipped'], noKey: (id) => [`no key for ${id}`], saved: (name) => [`saved ${name}`] },
  patchFor: (id, key) => ({ backend: id, key }),
  canTest: true,
}
const KEY = 'ak-abcdefghijklmnopqrstuvwxyz'

describe('first-run flow', () => {
  it('starts by listing the providers', () => {
    const turn = firstRunStart(options)
    expect(turn.state).toEqual({ step: 'choose' })
    expect(turn.lines).toEqual(['', 'Hi', '', 'Which AI provider do you have (or want to use)?', '', '  1) Alpha', '     first', '  2) Beta', '     second', ''])
    expect(turn.ask).toBe('Type 1-2 and press Enter (or just Enter to skip): ')
  })
  it('skips on an empty or out-of-range choice', () => {
    for (const answer of ['', '0', '3', 'x']) {
      const turn = firstRunAnswer({ step: 'choose' }, answer, options)
      expect(turn.state).toEqual({ step: 'done', outcome: 'skipped' })
      expect(turn.lines).toEqual(['', 'skipped', ''])
    }
  })
  it('shows the walkthrough, then checks the pasted key live', () => {
    const key = firstRunAnswer({ step: 'choose' }, '2', options)
    expect(key.state).toEqual({ step: 'key', provider: 1, attempt: 1 })
    expect(key.lines.join('\n')).toContain('beta.test/guide')
    expect(key.lines.join('\n')).toContain('beta.test/limit')
    const testing = firstRunAnswer(key.state, '"bk-abcdefghijklmnopqrstuvwxyz"', options)
    expect(testing.testKey).toEqual({ provider: 1, key: 'bk-abcdefghijklmnopqrstuvwxyz' })
    const done = firstRunKeyTested(testing.state, { status: 'unverified', message: 'maybe' }, options)
    expect(done.state).toEqual({ step: 'done', outcome: 'saved', patch: { backend: 'b', key: 'bk-abcdefghijklmnopqrstuvwxyz' } })
    expect(done.lines).toEqual(['  ! maybe', '', 'saved Beta', ''])
  })
  it('saves without a live check when none is available', () => {
    const turn = firstRunAnswer({ step: 'key', provider: 0, attempt: 1 }, KEY, { ...options, canTest: false })
    expect(turn.state).toMatchObject({ step: 'done', outcome: 'saved' })
  })
  it('gives up after the allowed attempts, or at once on an empty answer', () => {
    let state: FirstRunState = { step: 'key', provider: 0, attempt: 1 }
    for (let n = 1; n < 3; n++) {
      const turn = firstRunAnswer(state, 'bad', options)
      expect(turn.lines).toEqual(['  ✗ must start with ak-'])
      expect(turn.ask).toBeDefined()
      state = turn.state
    }
    const last = firstRunAnswer(state, 'bad', options)
    expect(last.state).toEqual({ step: 'done', outcome: 'no_key' })
    expect(last.lines).toEqual(['  ✗ must start with ak-', '', 'no key for a', ''])
    expect(firstRunAnswer({ step: 'key', provider: 0, attempt: 1 }, ' ', options).lines).toEqual(['', 'no key for a', ''])
  })
  it('a key the provider refuses is asked for again', () => {
    const turn = firstRunKeyTested({ step: 'testing', provider: 0, attempt: 1, key: KEY }, { status: 'invalid', message: 'nope' }, options)
    expect(turn.state).toEqual({ step: 'key', provider: 0, attempt: 2 })
    expect(turn.lines).toEqual(['  ✗ nope'])
  })
  it('runs over a prompt port and saves once', async () => {
    const answers = ['1', KEY]
    const log: string[] = []
    const saved: unknown[] = []
    const result = await runFirstRun(options, { ask: async () => answers.shift()!, log: (l) => log.push(l), testKey: async () => ({ status: 'valid' }), save: async (p) => void saved.push(p) })
    expect(result.outcome).toBe('saved')
    expect(saved).toEqual([{ backend: 'a', key: KEY }])
    expect(log).toContain('  Checking your key…')
  })
  it('saves nothing when skipped', async () => {
    const saved: unknown[] = []
    const result = await runFirstRun(options, { ask: async () => '', log: () => {}, save: async (p) => void saved.push(p) })
    expect(result).toEqual({ outcome: 'skipped' })
    expect(saved).toEqual([])
  })
})
