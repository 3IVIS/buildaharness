import { defineSettings, formatChoices, parseSettingList, SettingError } from './settings'

interface Config {
  mode: string
  verbose: boolean
  token?: string
  limit?: number
  retries?: number
  hosts?: string[]
  extra?: Record<string, number>
}

const settings = defineSettings<Config>(
  {
    mode: { type: 'enum', choices: ['fast', 'safe'], default: 'safe', env: 'APP_MODE', buildEnv: 'VITE_APP_MODE' },
    verbose: { type: 'boolean', default: false, env: 'APP_VERBOSE' },
    token: { type: 'string', secret: true, env: 'APP_TOKEN', buildEnv: 'VITE_APP_TOKEN' },
    limit: { type: 'positive', env: 'APP_LIMIT', help: 'a ceiling' },
    retries: { type: 'positive', integer: true },
    hosts: { type: 'list', env: 'APP_HOSTS' },
    extra: { type: 'json' },
  },
  [(c) => (c.mode === 'fast' && !c.token ? 'fast needs a token' : undefined)],
)

describe('defineSettings', () => {
  it('applies override > persisted > default and ignores unknown and undefined values', () => {
    const persisted = JSON.parse('{"__proto__": {"token": "stolen"}, "bogus": 1, "mode": "fast", "verbose": true}')
    const { config, overridden } = settings.resolve(persisted, { verbose: false, token: undefined })
    expect(config).toEqual({ mode: 'fast', verbose: false })
    expect(Object.getPrototypeOf(config)).toBe(Object.prototype)
    expect([...overridden]).toEqual(['verbose'])
    expect(settings.resolve().config).toEqual({ mode: 'safe', verbose: false })
  })

  it('reads the environment: an empty variable is set on a command line and not in a build', () => {
    expect(settings.fromEnv({ APP_TOKEN: '' }, 'cli').values).toEqual({ token: '' })
    expect(settings.fromEnv({ VITE_APP_TOKEN: '' }, 'build').values).toEqual({})
    expect(settings.fromEnv({ APP_LIMIT: '2.5', APP_HOSTS: ' a, ,b ' }, 'cli').values).toEqual({ limit: 2.5, hosts: ['a', 'b'] })
  })

  it('fails closed on a boolean and drops an unknown word, with warnings naming the variable', () => {
    const { values, warnings } = settings.fromEnv({ APP_VERBOSE: 'yes', APP_MODE: 'quick' }, 'cli')
    expect(values).toEqual({ verbose: false })
    expect(warnings).toEqual([expect.stringContaining('APP_MODE'), expect.stringContaining('APP_VERBOSE="yes"')])
  })

  it('parses typed values and throws SettingError', () => {
    expect(settings.parse('verbose', 'true')).toBe(true)
    expect(settings.parse('retries', '3')).toBe(3)
    expect(settings.parse('extra', '{"a":1}')).toEqual({ a: 1 })
    expect(() => settings.parse('verbose', '1')).toThrow(SettingError)
    expect(() => settings.parse('mode', 'x')).toThrow('mode must be "fast" or "safe"')
    expect(() => settings.parse('limit', '0')).toThrow('limit must be a positive number')
    expect(() => settings.parse('retries', '1.5')).toThrow('retries must be a positive integer')
    expect(() => settings.parse('extra', '{')).toThrow(SettingError)
  })

  it('reports positive settings that are not, naming the variable', () => {
    const config = settings.resolve({}, { limit: Number('abc') }).config
    expect(settings.invalid(config)).toEqual(['limit must be a positive number (got null); check APP_LIMIT.'])
    expect(settings.invalid(config, { keys: ['retries'] })).toEqual([])
  })

  it('checks the configuration a patch would give', () => {
    const existing = settings.resolve().config
    expect(() => settings.validate({ mode: 'fast' }, existing)).toThrow('fast needs a token')
    expect(() => settings.validate({ mode: 'fast', token: 't' }, existing)).not.toThrow()
  })

  it('lists settings with secrets masked and pins marked', () => {
    const text = settings.format(settings.resolve({ token: 'sk-secret', limit: 3 }).config, new Set(['verbose']))
    expect(text).not.toContain('sk-secret')
    expect(text).toContain('********')
    expect(text).toContain('(env-pinned: APP_VERBOSE)')
    expect(text).toContain('\n      a ceiling')
    expect(text).toMatch(/hosts\s+\(not set\)/)
  })

  it('helpers', () => {
    expect(formatChoices(['a', 'b', 'c'])).toBe('"a", "b" or "c"')
    expect(parseSettingList(' x ,, y')).toEqual(['x', 'y'])
  })
})
