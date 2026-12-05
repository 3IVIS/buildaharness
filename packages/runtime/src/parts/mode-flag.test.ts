import { choiceOrDefault, formatSwitchMap, modeFromEnv, modeReaders } from './mode-flag'
import type { FeatureDef } from './features'

const DEF: FeatureDef = { id: 'planMode', kind: 'mode', description: 'x', default: 'legacy', choices: ['gated', 'legacy'], who: 'user', env: 'APP_PLAN_MODE' }
const ON: FeatureDef = { id: 'goal', kind: 'mode', description: 'x', default: 'enabled', choices: ['enabled', 'disabled'], who: 'user', env: 'APP_GOAL' }

describe('modeFromEnv', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('reads a choice, and the default for an unset or empty value without a warning', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(modeFromEnv(DEF, 'gated')).toBe('gated')
    expect(modeFromEnv(DEF, undefined)).toBe('legacy')
    expect(modeFromEnv(DEF, '')).toBe('legacy')
    expect(err).not.toHaveBeenCalled()
  })

  it('warns, naming the variable, and uses the default for a word that is not a choice (no trimming)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(modeFromEnv(DEF, ' gated', 'MY_VAR')).toBe('legacy')
    expect(err).toHaveBeenCalledWith('[warning] MY_VAR=" gated" is not "gated" or "legacy" — using the default (legacy).')
  })
})

describe('modeReaders', () => {
  it('normalizes, resolves an environment and tests enabled', () => {
    const goal = modeReaders<'enabled' | 'disabled'>(ON)
    expect(goal.default).toBe('enabled')
    expect(goal.normalize('disabled')).toBe('disabled')
    expect(goal.resolve({ APP_GOAL: 'disabled' })).toBe('disabled')
    expect(goal.resolve({})).toBe('enabled')
    expect(goal.enabled(undefined)).toBe(true)
    expect(goal.enabled('disabled')).toBe(false)
    expect(modeReaders(DEF).enabled(undefined)).toBe(false)
  })
})

describe('choiceOrDefault and formatSwitchMap', () => {
  it('reads a choice, never some other valid-looking word', () => {
    const read = choiceOrDefault(['a', 'b', 'proxy'] as const, 'proxy')
    expect(read('b')).toBe('b')
    expect(read('B')).toBe('proxy')
  })

  it('lists changed switches, or says there are none', () => {
    expect(formatSwitchMap({ x: true, y: false }, '(defaults)')).toBe('x=on y=off')
    expect(formatSwitchMap(undefined, '(defaults)')).toBe('(defaults)')
  })
})
