// @vitest-environment node
// The design's `config` section (the typed settings table with its views, and the layer rows): what it checks, what it writes, and that a design
// without it is written as before (the other suites pin those bytes; here only that no file of `config` appears).
import { describe, expect, it } from 'vitest'
import { GeneratorError, generateProject } from '../src/index.js'

const base = (): any => ({
  design_version: '0.1',
  identity: { id: 'cfg-demo', name: 'Config demo', version: '0.1.0', envPrefix: 'CFGDEMO' },
  settings: {
    mode: { type: 'enum', choices: ['on', 'off'], default: 'on', env: 'CFGDEMO_MODE', build_env: 'VITE_CFGDEMO_MODE', hooks: ['from_env'], help: 'On or off.' },
    token: { type: 'string', secret: true, default: '', env: 'OTHER_TOKEN', env_exact: true },
    limit: { type: 'positive', integer: true, env: 'CFGDEMO_LIMIT' },
    stored: { type: 'json', read_only: 'Edit it with the layers command.' },
  },
  config: {
    positive_keys: ['limit'],
    layers: {
      sections: [{ group: 'checks', heading: 'Checks' }, { group: 'floor', heading: 'Floor' }],
      footer: ['Change with: layers on <id>'],
      list_hint: 'Run layers.',
      rows: [
        { id: 'first', group: 'checks', flag: 'CFG_FIRST', default_on: true, summary: 'First.', cost: 'none', evidence: 'none' },
        { id: 'second', group: 'checks', flag: 'CFG_SECOND', default_on: false, summary: 'Second.', cost: 'a call', evidence: 'none', requires: ['first'] },
        { id: 'lock', group: 'floor', default_on: true, summary: 'Locked.', cost: 'none', evidence: 'always', caution: 'Locked.' },
        { id: 'tail', group: 'floor', default_on: true, summary: 'Follows.', cost: 'none', evidence: 'none', follows: 'first' },
      ],
    },
  },
  actions: {},
  custom_actions: { 'list-settings': { description: 'List.', input: { type: 'object', properties: {} }, output: { type: 'object', properties: { shown: { type: 'boolean' } } } } },
})

const issues = (d: unknown): string => {
  try {
    generateProject(d)
    return ''
  } catch (e) {
    expect(e).toBeInstanceOf(GeneratorError)
    return (e as Error).message
  }
}

describe('a design with config', () => {
  it('writes the table with its views, the layers, a hooks stub that is yours, and a test', () => {
    const files = generateProject(base())
    const get = (p: string): string => files.find((f) => f.path === p)!.content
    const settings = get('src/settings.ts')
    expect(settings).toContain("mode: { type: 'enum', choices: ['on', 'off'], default: 'on', env: 'CFGDEMO_MODE', buildEnv: 'VITE_CFGDEMO_MODE', help: 'On or off.', ...SETTING_HOOKS.mode },")
    expect(settings).toContain("stored: { type: 'json', readOnly: 'Edit it with the layers command.' },")
    expect(settings).toContain("export const POSITIVE_NUMERIC_KEYS = ['limit'] as const")
    expect(settings).toContain('stored?: Record<string, unknown>')
    expect(get('src/layers.ts')).toContain("{ id: 'tail', group: 'floor', defaultOn: true, summary: 'Follows.', cost: 'none', evidence: 'none', followsLayer: 'first' },")
    expect(get('src/layers.ts')).toContain("{ id: 'second', group: 'checks', flag: 'CFG_SECOND', defaultOn: false, summary: 'Second.', cost: 'a call', evidence: 'none', requires: ['first'] },")
    const stub = files.find((f) => f.path === 'src/setting-hooks.ts')!
    expect(stub.yours).toBe(true)
    expect(stub.content).toContain('mode: {}, // from_env')
    expect(files.some((f) => f.path === 'test/config.test.ts')).toBe(true)
    expect(generateProject(base())).toEqual(files)
  })

  it('writes no hooks stub when no setting needs code, and no layers file without layers', () => {
    const d = base()
    delete d.settings.mode.hooks
    delete d.config.layers
    const paths = generateProject(d).map((f) => f.path)
    expect(paths).not.toContain('src/setting-hooks.ts')
    expect(paths).not.toContain('src/layers.ts')
    expect(paths).toContain('src/settings.ts')
  })

  it('writes none of it for a design without config', () => {
    const d = base()
    delete d.config
    for (const s of Object.values<any>(d.settings)) for (const k of ['env_exact', 'build_env', 'read_only', 'hooks']) delete s[k]
    d.settings.stored = { type: 'string' }
    d.settings.token.env = 'CFGDEMO_TOKEN'
    const files = generateProject(d)
    expect(files.map((f) => f.path)).not.toEqual(expect.arrayContaining(['src/layers.ts']))
    expect(files.find((f) => f.path === 'src/settings.ts')!.content).not.toContain('SETTINGS_TABLE')
  })

  it('refuses the new keys of a setting when the design has no config', () => {
    const d = base()
    delete d.config
    const text = issues(d)
    for (const key of ['env_exact', 'build_env', 'read_only', 'hooks']) expect(text).toContain(`.${key}: needs the design's \`config\` section`)
  })

  it('refuses a bad positive key, a bad group, a bad follow, a bad require and a repeated flag', () => {
    const d = base()
    d.config.positive_keys = ['mode', 'ghost']
    d.config.layers.rows[0].group = 'nowhere'
    d.config.layers.rows[3].follows = 'tail'
    d.config.layers.rows[1].requires = ['ghost']
    d.config.layers.rows[2].flag = 'CFG_FIRST'
    const text = issues(d)
    expect(text).toContain('config.positive_keys[0]: "mode" is a enum setting, not a positive number')
    expect(text).toContain('config.positive_keys[1]: "ghost" is not a setting')
    expect(text).toContain('config.layers.rows[0].group: "nowhere" is not one of the sections')
    expect(text).toContain('config.layers.rows[3].follows: "tail" cannot follow itself')
    expect(text).toContain('config.layers.rows[1].requires[0]: "ghost" is not one of the rows')
    expect(text).toContain('config.layers.rows[2].flag: CFG_FIRST is already the flag of config.layers.rows[0]')
  })

  it('refuses a follower that has a flag, an env without the prefix, and a build variable twice', () => {
    const d = base()
    d.config.layers.rows[3].flag = 'CFG_TAIL'
    d.settings.limit.env = 'WRONG_LIMIT'
    d.settings.token.build_env = 'VITE_CFGDEMO_MODE'
    const text = issues(d)
    expect(text).toContain('a layer that follows another has no flag, requires or caution of its own')
    expect(text).toContain('settings.limit.env: must start with CFGDEMO_')
    expect(text).toContain('VITE_CFGDEMO_MODE is already the build variable of settings.mode')
  })

  it('writes the rules of config.rules into the settings file and refuses a rule over a setting that does not exist', () => {
    const d = base()
    d.config.rules = [{ when: { mode: 'on' }, checks: [{ missing: ['token'], message: 'mode {mode} needs token.' }] }]
    const settings = generateProject(d).find((f) => f.path === 'src/settings.ts')!.content
    expect(settings).toContain('settingRulesFromData<Config>(')
    expect(settings).toContain('settingsEnvView<Config>(SETTINGS_TABLE, RULES)')
    expect(settings).toContain('mode {mode} needs token.')
    d.config.rules = [{ when: { ghost: true }, checks: [{ if: { phantom: 'x' }, missing: ['nope'], message: 'needs {absent}.' }] }]
    const text = issues(d)
    for (const at of ['rules[0].when', 'rules[0].checks[0].if', 'rules[0].checks[0].missing', 'rules[0].checks[0].message']) expect(text).toContain(`config.${at}`)
    expect(generateProject(base()).find((f) => f.path === 'src/settings.ts')!.content).not.toContain('RULES')
  })

  it('allows an empty default for a secret, not a real value', () => {
    expect(issues(base())).toBe('')
    const d = base()
    d.settings.token.default = 'abc'
    expect(issues(d)).toContain('a secret setting has no default')
  })
})
