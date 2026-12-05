// @vitest-environment node
// W19-B PROOF FOR THE TYPED SETTINGS TABLE AND THE LAYER ROWS (step G, work queue "config-keys TABLE/LAYER_SETTINGS rows need a design section").
// A design whose `settings` and `config` sections are Aielia's own data (packages/aielia/src/config-table.design.json, the file config-keys.ts and
// layer-switch-table.ts read at run time) is generated into a project; the project's `src/settings.ts` and `src/layers.ts` are then compared with the
// values Aielia's config-keys.ts and layer-settings.ts export: ENV_KEYS, envVarFor on both surfaces, ENUM_CHOICES, CONFIG_KEY_HELP, SECRET_CONFIG_KEYS,
// the keys, defaults and typed-in parsing of SETTINGS, the positive keys, LAYER_SETTINGS and the layer listing. What the generator cannot write is the code
// of a `hooks` entry (how an environment word becomes the value, how a value is shown): the project's own `src/setting-hooks.ts` is a stub, and the
// comparisons below say which values depend on it and are left out (fromEnv of the hooked keys, format of proxyUrl and layers).
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateProject, loadCatalogue, writeProject } from '../../app-generator/src/index.js'
import { libraryProblem, linkWorkspaceLibraries, tsc, vitest as runVitest } from './support.js'
import tableDesign from '../../aielia/src/config-table.design.json'
import { PLAN_MODE_HELP } from '../../aielia/src/plan-mode-flag.js'
import * as configKeys from '../../aielia/src/config-keys.js'
import * as layerSettings from '../../aielia/src/layer-settings.js'

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 })

const problem = libraryProblem()

/** Aielia's table as a design: the data file, plus the one help text that lives with its flag in the app. */
const design = (): Record<string, unknown> => {
  const settings = JSON.parse(JSON.stringify(tableDesign.settings)) as Record<string, Record<string, unknown>>
  settings.planMode!.help = PLAN_MODE_HELP
  return {
    design_version: '0.1',
    identity: { id: 'aielia-config', name: 'Aielia config', version: '0.1.0', envPrefix: 'ASSISTANT' },
    settings,
    config: JSON.parse(JSON.stringify(tableDesign.config)),
    actions: {},
    // the generated app needs one action to be an app; the proof is about its settings
    custom_actions: { 'list-settings': { description: 'List the settings.', input: { type: 'object', properties: {} }, output: { type: 'object', properties: { shown: { type: 'boolean' } } } } },
  }
}

let projectDir = ''
let built: { code: number; out: string } = { code: 1, out: 'not built' }
beforeAll(async () => {
  if (problem) return
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-config-proof-')), 'project')
  await writeProject(generateProject(design()), dir)
  await linkWorkspaceLibraries(dir)
  projectDir = dir
  built = await tsc(dir, ['-p', 'tsconfig.build.json'])
})
afterAll(async () => {
  if (projectDir) await rm(dirname(projectDir), { recursive: true, force: true })
})

const load = async <T>(file: string): Promise<T> => (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, 'dist', file)).href)) as T

describe('the design of Aielia\'s table', () => {
  it('is a valid design, and the generator writes the table, the layers, a hooks stub and a test', () => {
    const files = generateProject(design())
    const paths = files.map((f) => f.path)
    expect(paths).toEqual(expect.arrayContaining(['src/settings.ts', 'src/layers.ts', 'src/setting-hooks.ts', 'test/config.test.ts']))
    expect(files.find((f) => f.path === 'src/setting-hooks.ts')?.yours).toBe(true)
    const settings = files.find((f) => f.path === 'src/settings.ts')!.content
    expect(settings).toContain('export const SETTINGS_TABLE: Record<keyof Config, SettingDef> = {')
    expect(settings).toContain('...SETTING_HOOKS.llmBackend')
  })

  it('writes the same bytes twice', () => {
    expect(generateProject(design())).toEqual(generateProject(design()))
  })

  it('is refused by an export: the table and its views are for the generated project', () => {
    const result = validateDesign(design(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    const text = JSON.stringify(result)
    expect(text).toContain('exports do not carry the typed settings table')
    expect(text).toContain('settings.llmBackend.build_env')
  })

  it('needs `config` for every new key of a setting', () => {
    const d = design()
    delete d.config
    expect(() => generateProject(d)).toThrow(GeneratorError)
    try {
      generateProject(d)
    } catch (e) {
      expect(JSON.stringify((e as GeneratorError).issues)).toContain('needs the design\'s `config` section')
    }
  })
})

describe.skipIf(problem)('the generated project', () => {
  it('typechecks, builds and passes its own tests as generated', async () => {
    vi.useRealTimers()
    expect(built).toEqual({ code: 0, out: '' })
    expect(await tsc(projectDir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    const ran = await runVitest(projectDir)
    expect(ran.code, ran.out).toBe(0)
    expect(ran.out).toContain('config.test.ts')
  })

  it('has the values of Aielia\'s config-keys.ts: variables per surface, choices, help, secrets, keys, defaults, parsing', async () => {
    const gen = await load<Record<string, any>>('settings.js')
    expect(gen.ENV_KEYS).toEqual(configKeys.ENV_KEYS)
    expect(gen.envVarFor('cli')).toEqual(configKeys.envVarFor('cli'))
    expect(gen.envVarFor('vite')).toEqual(configKeys.envVarFor('vite'))
    expect(gen.ENUM_CHOICES).toEqual(configKeys.ENUM_CHOICES)
    expect(gen.CONFIG_KEY_HELP).toEqual(configKeys.CONFIG_KEY_HELP)
    expect([...gen.SECRET_CONFIG_KEYS]).toEqual([...configKeys.SECRET_CONFIG_KEYS])
    expect(gen.POSITIVE_NUMERIC_KEYS).toEqual(configKeys.POSITIVE_NUMERIC_KEYS)
    expect(gen.settings.keys).toEqual(configKeys.SETTINGS.keys)
    expect(gen.settings.resolve({}).config).toEqual(configKeys.SETTINGS.resolve({}).config)
    const samples = ['', 'x', '1', '0', '-3', '2.5', 'true', 'off', 'enabled', 'disabled', 'gated', 'smtp', 'proxy', 'claude-cli', 'a,b', '{"a":1}', 'auto', 'staged', 'static', 'direct']
    for (const key of configKeys.SETTINGS.keys as string[]) {
      for (const raw of samples) {
        const run = (settings: { parse(key: string, raw: string): unknown }): unknown => {
          try {
            return settings.parse(key, raw)
          } catch (e) {
            return `refused: ${(e as Error).message}`
          }
        }
        expect(run(gen.settings), `${key} typed as ${JSON.stringify(raw)}`).toEqual(run(configKeys.SETTINGS))
      }
    }
    const bad = { ...configKeys.SETTINGS.resolve({}).config, sessionCostLimitUsd: -1, smtpPort: 1.5 }
    expect(gen.findInvalidNumericSettings(bad)).toEqual(configKeys.findInvalidNumericSettings(bad as never))
  })

  it('reads the variables of the keys that need no code, as Aielia does', async () => {
    const gen = await load<Record<string, any>>('settings.js')
    const hooked = Object.entries(tableDesign.settings).filter(([, s]) => (s as { hooks?: string[] }).hooks?.includes('from_env')).map(([k]) => k)
    const env: Record<string, string> = {}
    for (const e of configKeys.ENV_KEYS) if (!hooked.includes(e.key as string)) for (const name of [e.cli, e.vite]) if (name) env[name] = '5'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const surface of ['cli', 'vite'] as const) {
      expect(gen.envOverridesFrom(env, surface)).toEqual(
        Object.fromEntries(Object.entries(configKeys.envOverridesFrom(env, surface)).filter(([k]) => !hooked.includes(k))),
      )
    }
    warn.mockRestore()
  })

  it('has the layer rows and the listing of Aielia\'s layer-settings.ts', async () => {
    const gen = await load<Record<string, any>>('layers.js')
    expect(gen.LAYER_SETTINGS).toEqual(layerSettings.LAYER_SETTINGS)
    expect(gen.formatLayerListing(undefined, new Set(), {})).toBe(layerSettings.formatLayerListing(undefined, new Set(), {}))
    const choices = { semantic_contradiction: false, decomposition_reframe: true, reviewer_revision: true }
    const genEnv: Record<string, string | undefined> = {}
    const aieliaEnv: Record<string, string | undefined> = {}
    expect(gen.applyLayerSettings(choices, genEnv).pinned).toEqual(layerSettings.applyLayerSettings(choices, aieliaEnv).pinned)
    expect(genEnv).toEqual(aieliaEnv)
    expect(gen.layerWarnings(choices, new Set(), genEnv)).toEqual(layerSettings.layerWarnings(choices, new Set(), aieliaEnv))
    expect(gen.withLayerChoice({}, 'failure_match', false)).toEqual(layerSettings.withLayerChoice({}, 'failure_match', false))
    expect(() => gen.withLayerChoice({}, 'approval_staging', false)).toThrow()
  })
})

