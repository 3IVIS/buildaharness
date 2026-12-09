// What a design's `config` becomes: src/settings.ts with the typed table and the views derived from it (the environment variable names, the
// choices, the help, the secret keys, the bad-number check), src/layers.ts with the layer rows over the shared `layer_switches` part, a stub
// src/setting-hooks.ts for the settings that say they need code (written once, never overwritten), and test/config.test.ts. Nothing is
// written for a design that has no `config`, and its src/settings.ts is the one `settingsFile` writes.
import type { DesignSetting } from '@buildaharness/flow-spec/design'
import { settingType } from './emit-core.js'
import type { Model } from './model.js'
import { RT, assemble, lit, type, value } from './section-support.js'
import { Lines, member, prop, str } from './text.js'

export interface ConfigFile {
  path: string
  content: string
  yours?: true
}

const defaultText = (s: DesignSetting): string => (Array.isArray(s.default) ? `[${s.default.map(str).join(', ')}]` : typeof s.default === 'string' ? str(s.default) : String(s.default))

/** One entry of the typed table, as `defineSettings` reads it. */
function entry(m: Model, key: string, s: DesignSetting): string {
  const model = m.d.model
  const parts = [`type: ${str(s.type)}`]
  if (s.choices) parts.push(`choices: ${key === model?.backend_setting ? 'BACKENDS' : `[${s.choices.map(str).join(', ')}]`}`)
  if (s.choices_error) parts.push(`choicesError: ${str(s.choices_error)}`)
  if (s.default !== undefined) parts.push(`default: ${defaultText(s)}`)
  if (s.integer) parts.push('integer: true')
  if (s.secret) parts.push('secret: true')
  if (s.env) parts.push(`env: ${str(s.env)}`)
  if (s.build_env) parts.push(`buildEnv: ${str(s.build_env)}`)
  if (s.build_env_display_only) parts.push('buildEnvDisplayOnly: true')
  if (s.read_only) parts.push(`readOnly: ${str(s.read_only)}`)
  if (s.help) parts.push(`help: ${str(s.help)}`)
  if (s.hooks?.length) parts.push(`...${member('SETTING_HOOKS', key)}`)
  return `${prop(key)}: { ${parts.join(', ')} },`
}

const hookedKeys = (m: Model): string[] => Object.entries(m.d.settings).filter(([, s]) => s.hooks?.length).map(([k]) => k)

function settingsWithViews(m: Model, header: string): string {
  const model = m.d.model
  const config = m.d.config!
  const code = new Lines()
  if (model) code.push(`export const BACKENDS = [${model.backends.map(str).join(', ')}] as const`, 'export type Backend = (typeof BACKENDS)[number]', '')
  code.block('export interface Config {', () => {
    for (const [key, s] of Object.entries(m.d.settings)) code.push(`${prop(key)}${s.default === undefined ? '?' : ''}: ${settingType(m, key, s)}`)
  })
  code.blank()
  code.push("/** The design's settings as the shared settings part reads them: one entry per key, in the design's order. */")
  code.block('export const SETTINGS_TABLE: Record<keyof Config, SettingDef> = {', () => {
    for (const [key, s] of Object.entries(m.d.settings)) code.push(entry(m, key, s))
  }, '}')
  const positive = config.positive_keys ?? Object.entries(m.d.settings).filter(([, s]) => s.type === 'positive').map(([k]) => k)
  code.push(
    '',
    ...(config.rules ? ['/** Combinations that cannot work, from the design\'s `config.rules`. */', `const RULES = settingRulesFromData<Config>(${JSON.stringify(config.rules, null, 2)})`, ''] : []),
    `const VIEW = settingsEnvView<Config>(SETTINGS_TABLE${config.rules ? ', RULES' : ''})`,
    '',
    'export const settings = VIEW.settings',
    '',
    ...(config.rules
      ? [
          "/** The combination of settings that cannot work (the design's `config.rules`), or undefined. Checked where a configuration is loaded as well as when a value is set. */",
          'export function configProblem(config: Config): string | undefined {',
          '  try {',
          '    VIEW.settings.validate({}, config)',
          '    return undefined',
          '  } catch (e) {',
          '    if (e instanceof SettingError) return e.message',
          '    throw e',
          '  }',
          '}',
          '',
        ]
      : []),
    '/** Never printed in full: shown masked regardless of value. */',
    'export const SECRET_CONFIG_KEYS: ReadonlySet<keyof Config> = VIEW.secretKeys',
    '',
    '/** The settings that an environment variable can pin, and their names per surface (`cli`: the process environment, `vite`: the build). */',
    'export const ENV_KEYS: readonly EnvKeySpec<Config>[] = VIEW.envKeys',
    '',
    '/** The variable that can pin a key on a surface, for showing next to a value. */',
    'export const envVarFor = VIEW.envVarFor',
    '',
    '/** The `overrides` of `settings.resolve` from one surface\'s environment: only a key whose variable is set. */',
    'export function envOverridesFrom(env: Readonly<Record<string, string | undefined>>, surface: EnvSurface): Partial<Config> {',
    '  return VIEW.envOverridesFrom(env, surface)',
    '}',
    '',
    '/** Keys whose values are a fixed set of words. */',
    'export const ENUM_CHOICES: Partial<Record<keyof Config, readonly string[]>> = VIEW.enumChoices',
    '',
    '/** Plain-words explanations of the settings whose values do not explain themselves. */',
    'export const CONFIG_KEY_HELP: Partial<Record<keyof Config, string>> = VIEW.keyHelp',
    '',
    '/** The positive numbers, in the order problems are reported. */',
    `export const POSITIVE_NUMERIC_KEYS = [${positive.map(str).join(', ')}] as const`,
    '',
    '/** The positive settings that hold something else (a bad value makes every `spent >= NaN` check false, which switches a ceiling off). */',
    "export function findInvalidNumericSettings(config: Config, surface: EnvSurface = 'cli', keys: readonly (typeof POSITIVE_NUMERIC_KEYS)[number][] = POSITIVE_NUMERIC_KEYS): string[] {",
    '  return VIEW.findInvalidNumeric(config, surface, keys)',
    '}',
  )
  return assemble(header, code.toString(), [
    value(RT, 'settingsEnvView'),
    ...(config.rules ? [value(RT, 'settingRulesFromData'), value(RT, 'SettingError')] : []),
    type(RT, 'SettingDef'),
    type(RT, 'EnvKeySpec'),
    type(RT, 'EnvSurface'),
    value('./setting-hooks.js', 'SETTING_HOOKS'),
  ])
}

function hooksStub(m: Model, header: string): string {
  const keys = hookedKeys(m)
  const code = new Lines()
  code.push('/**', ' * The code these settings need, written by you: `fromEnv` reads the value of the environment variable (return undefined to leave the', ' * setting unset), `format` shows a set value. Written once by the generator, never overwritten. Each entry below is empty until you fill it.', ' */')
  code.block(`export const SETTING_HOOKS: { [K in ${keys.map(str).join(' | ')}]: Pick<SettingDef, 'fromEnv' | 'format'> } = {`, () => {
    for (const k of keys) {
      const hooks = m.d.settings[k]!.hooks!
      code.push(`${prop(k)}: {}, // ${hooks.join(' and ')}`)
    }
  }, '}')
  return assemble(header, code.toString(), [type(RT, 'SettingDef')])
}

function layersFile(m: Model, header: string): string {
  const layers = m.d.config!.layers!
  const groups = layers.sections.map((s) => str(s.group)).join(' | ')
  const code = new Lines()
  code.push(`export type LayerGroup = ${groups}`, '', 'export interface LayerSetting extends LayerRowBase {', '  group: LayerGroup', '}', '')
  code.push('/** The reasoning layers as data: one row per layer, in the order the listing shows them. */')
  code.block('export const LAYER_SETTINGS: readonly LayerSetting[] = [', () => {
    for (const r of layers.rows) {
      const parts = [`id: ${str(r.id)}`, `group: ${str(r.group)}`]
      if (r.flag) parts.push(`flag: ${str(r.flag)}`)
      parts.push(`defaultOn: ${r.default_on}`, `summary: ${str(r.summary)}`, `cost: ${str(r.cost)}`, `evidence: ${str(r.evidence)}`)
      if (r.caution) parts.push(`caution: ${str(r.caution)}`)
      if (r.follows) parts.push(`followsLayer: ${str(r.follows)}`)
      if (r.requires) parts.push(`requires: [${r.requires.map(str).join(', ')}]`)
      code.push(`{ ${parts.join(', ')} },`)
    }
  }, ']')
  code.push('', 'const SWITCHES = createLayerSwitches<LayerSetting>(LAYER_SETTINGS, {')
  code.push(`  sections: [${layers.sections.map((s) => `[${str(s.group)}, ${str(s.heading)}]`).join(', ')}],`, `  footer: ${lit(layers.footer)},`, `  listHint: ${str(layers.list_hint)},`, '})', '')
  code.push(
    'export const findLayer = SWITCHES.findLayer',
    '/** The layers that have no switch of their own and are on exactly when `leader` is. */',
    'export const followersOf = SWITCHES.followersOf',
    '/** The layers a layer needs that are currently off. */',
    'export const unmetRequirements = SWITCHES.unmetRequirements',
    '/** One line per switched-on layer that has no effect because a layer it needs is off. */',
    'export const layerWarnings = SWITCHES.layerWarnings',
    '/** The layers a person may change: everything with a flag. */',
    'export const isToggleable = SWITCHES.isToggleable',
    '/** Makes `env` reflect the saved choices; a flag that holds a value this did not write is left alone and reported as pinned. */',
    'export const applyLayerSettings = SWITCHES.applyLayerSettings',
    '/** What a layer will do right now: the saved choice, else its default; a pinned layer reports its env value. */',
    'export const effectiveState = SWITCHES.effectiveState',
    '/** The choices after setting one layer; throws on an unknown or locked id. */',
    'export const withLayerChoice = SWITCHES.withLayerChoice',
    '/** Drops anything in a saved value that is not a known toggleable layer with a boolean. */',
    'export const sanitizeLayerChoices = SWITCHES.sanitizeLayerChoices',
    'export const formatLayerListing = SWITCHES.formatLayerListing',
    'export { LayerSettingError }',
    'export type { AppliedLayers, LayerChoices }',
  )
  return assemble(header, code.toString(), [value(RT, 'createLayerSwitches'), value(RT, 'LayerSettingError'), type(RT, 'LayerRowBase'), type(RT, 'AppliedLayers'), type(RT, 'LayerChoices')])
}

/**
 * The rules a generated test can check on its own: the first check of a rule that has no `if`, whose `when` names exact values (a list is
 * its first word) and whose `missing` settings have no default (so the empty configuration leaves them unset). The patch is the `when`.
 */
export function rulesTested(m: Model): { patch: Record<string, unknown>; message: string }[] {
  const out: { patch: Record<string, unknown>; message: string }[] = []
  for (const rule of m.d.config?.rules ?? []) {
    const check = rule.checks.find((c) => c.if === undefined)
    if (!check) continue
    const patch: Record<string, unknown> = {}
    for (const [key, match] of Object.entries(rule.when)) patch[key] = Array.isArray(match) ? match[0] : match
    if (Object.values(patch).some((v) => v === true || v === undefined)) continue
    if (check.missing.some((k) => m.d.settings[k]?.default !== undefined || k in patch)) continue
    const message = check.message.replace(/\{(\w+)\}/g, (_, k: string) => String(patch[k] ?? `{${k}}`))
    if (message.includes('{')) continue
    out.push({ patch, message })
  }
  return out
}

function configTest(m: Model, header: string): string {
  const config = m.d.config!
  const code = new Lines()
  const names = [...(m.d.config?.rules ? ['configProblem'] : []), ...(rulesTested(m).length ? ['settings'] : []), 'ENV_KEYS', 'SETTINGS_TABLE', 'envOverridesFrom', 'envVarFor', 'findInvalidNumericSettings']
  code.push(`import { ${names.join(', ')} } from '../src/settings.js'`)
  if (config.layers) code.push("import { LAYER_SETTINGS, applyLayerSettings, findLayer, formatLayerListing } from '../src/layers.js'")
  code.push("import { describe, expect, it } from 'vitest'", '', "describe('the typed settings table', () => {")
  const withEnv = Object.entries(m.d.settings).filter(([, s]) => s.env || s.build_env)
  code.push("  it('names the variable of every setting that has one, in the design\\'s order', () => {")
  code.push(`    expect(ENV_KEYS.map((e) => e.key)).toEqual([${withEnv.map(([k]) => str(k)).join(', ')}])`)
  const first = Object.entries(m.d.settings).find(([, s]) => s.env)
  if (first) code.push(`    expect(envVarFor('cli')[${str(first[0])}]).toBe(${str(first[1].env!)})`)
  code.push(`    expect(Object.keys(SETTINGS_TABLE)).toEqual(${lit(Object.keys(m.d.settings))})`, '  })')
  if (first) {
    code.push('', "  it('reads only the variables that are set', () => {", `    expect(envOverridesFrom({}, 'cli')).toEqual({})`, '  })')
  }
  code.push('', "  it('finds no bad number in an empty configuration', () => {", '    expect(findInvalidNumericSettings({} as never)).toEqual([])', '  })')
  const ruled = rulesTested(m)
  if (ruled.length) {
    code.push('', "  it('refuses the combinations of the design\\'s config.rules with their message', () => {")
    code.push('    const existing = settings.resolve({}, {}).config')
    for (const r of ruled) code.push(`    expect(() => settings.validate(${lit(r.patch)} as never, existing)).toThrow(${str(r.message)})`)
    code.push('  })')
    code.push('', "  it('finds the same problem in a configuration that was loaded, not only in a value being set', () => {")
    for (const r of ruled) code.push(`    expect(configProblem(settings.resolve(${lit(r.patch)} as never).config)).toBe(${str(r.message)})`)
    code.push('  })')
  }
  code.push('})')
  if (config.layers) {
    const row = config.layers.rows.find((r) => r.flag)
    code.push('', "describe('the layers', () => {", "  it('lists every row in the design\\'s order', () => {")
    code.push(`    expect(LAYER_SETTINGS.map((l) => l.id)).toEqual(${lit(config.layers.rows.map((r) => r.id))})`)
    code.push(`    const listing = formatLayerListing(undefined, new Set(), {})`)
    code.push(...config.layers.sections.map((s) => `    expect(listing).toContain(${str(s.heading)})`))
    code.push('  })')
    if (row) {
      code.push('', "  it('writes a saved choice into the flag and leaves another value alone', () => {")
      code.push('    const env: Record<string, string | undefined> = {}', `    const applied = applyLayerSettings({ ${prop(row.id)}: ${!row.default_on} }, env)`, `    expect(env[${str(row.flag!)}]).toBeDefined()`, '    expect(applied.pinned.size).toBe(0)', `    expect(findLayer(${str(row.id)})?.id).toBe(${str(row.id)})`, '  })')
    }
    code.push('})')
  }
  return `${header}\n\n${code.toString().replace(/^\n+/, '')}\n`
}

export function configFiles(m: Model, header: string): ConfigFile[] {
  if (!m.d.config) return []
  const files: ConfigFile[] = [{ path: 'src/settings.ts', content: settingsWithViews(m, header) }]
  if (hookedKeys(m).length) files.push({ path: 'src/setting-hooks.ts', content: hooksStub(m, header), yours: true })
  if (m.d.config.layers) files.push({ path: 'src/layers.ts', content: layersFile(m, header) })
  files.push({ path: 'test/config.test.ts', content: configTest(m, header) })
  return files
}
