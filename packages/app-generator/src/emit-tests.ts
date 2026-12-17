// The tests of the generated project: the design's cases through the app interface (the same files every target of the design
// must pass), and a few checks of the command line and of the app against its design.
import { rulesTested } from './emit-config.js'
import { featuresAppTests, featuresCliTests } from './emit-features.js'
import type { ActionCode } from './flow.js'
import type { Model } from './model.js'
import { Lines, importsUsed, prop, str, type ImportCandidate } from './text.js'

const RT = '@buildaharness/runtime'
const KIT = '@buildaharness/runtime/testkit'
const value = (module: string, name: string): ImportCandidate => ({ module, name })
const type = (module: string, name: string): ImportCandidate => ({ module, name, type: true })

/** The file: its header, the imports its code really uses, then the code. */
const assemble = (header: string, code: string, candidates: ImportCandidate[], pre = ''): string => {
  const imports = importsUsed(code, candidates).render()
  return `${header}\n${pre}\n${imports ? `${imports}\n\n` : ''}${code.replace(/^\n+/, '')}\n`
}

/** The settings that name a folder, as `{ folder: env.root }`. */
const rootsOf = (m: Model, value: string): string => `{ ${[...new Set([...m.ports.values()].map((p) => p.port.root_setting))].map((s) => `${prop(s)}: ${value}`).join(', ')} }`

/** src/case-target.ts: the app as a case drives it. No Node in it, so the cases also run in a page (browser-cases.ts). */
export function caseTargetFile(m: Model, actions: ActionCode[], header: string): string {
  const records = [...new Set([...m.judgements.values()].map((j) => j.def.records))]
  const code = new Lines()
  code.push("const DATA = '/data'", '')
  // what became of each item, per action that judges
  const judging = actions.filter((a) => a.returns.some((r) => r.role === 'judgeWritten'))
  if (judging.length) {
    code.push('/** What became of each document, as the test kit names it. */')
    code.block('const OUTCOMES: Record<string, (r: any) => Record<string, string>> = {', () => {
      for (const a of judging) {
        const find = (role: string) => a.returns.find((r) => r.role === role)
        const written = find('judgeWritten')!
        const j = m.judgements.get(written.of!)!
        const list = (role: string): string => (find(role) ? `r.${find(role)!.key}` : '[]')
        const skipped = [find('judgeNotJudged') ? `...r.${find('judgeNotJudged')!.key}` : '', find('listSkipped') ? `...r.${find('listSkipped')!.key}.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason }))` : ''].filter(Boolean)
        code.block(`${prop(a.name)}: (r) =>`, () => {
          code.block('outcomesOf({', () => {
            code.push(`written: r.${written.key}.map((v: any) => ({ id: v[${str(j.def.id_field)}], record: v })),`, `alreadyDone: ${list('judgeAlreadyDone')},`, `skipped: [${skipped.join(', ')}],`, `unanswered: ${list('judgeUnanswered')},`, `failed: ${list('judgeFailed')},`, `notAsked: ${list('judgeNotAsked')},`)
          }, '}),')
        }, '')
      }
    }, '}')
    code.blank()
  }
  if (m.hasDecisions) {
    code.push('/** The decision each action puts up, by the design\'s name for it: the key of a refused, declined or stopped outcome. */')
    const staged = actions.filter((a) => a.decision).map((a) => `${prop(a.name)}: ${str(a.decision!.name)}`)
    code.push(`const STAGES: Record<string, string> = { ${staged.join(', ')} }`, '')
  }
  code.push('/** The app as a case drives it: actions by name, the pending decision answered by choice, the kept records read back from the data folder. */')
  code.block('export function createCaseTarget(env: CaseEnv): CaseTarget {', () => {
    code.push(m.usesMailbox ? `const { config } = settings.resolve({ ...${rootsOf(m, 'env.root')}, ...env.config } as never)` : `const { config } = settings.resolve(${rootsOf(m, 'env.root')})`)
    code.push(`const app = createApp(config, { fs: env.fs, dataDir: DATA, settings: createMemorySettingsStore()${m.hasModel ? ', client: env.model' : ''}${m.usesMailbox ? ', mailbox: { provider: () => { if (!env.mailbox) throw new Error("the case has no mailbox"); return env.mailbox } }' : ''} })`)
    if (m.hasDecisions) code.push('let pending: Decision | undefined', 'let decided = ' + "''" + ' // the design\'s name of the decision that is pending')
    code.blank()
    code.block('async function finish(job: ReturnType<typeof app.session.start>): Promise<Awaited<typeof job.done>> {', () => {
      code.push('job.subscribe((e: AppEvent) => {')
      code.push(m.hasDecisions ? "  if (e.kind === 'decision') pending = e.request" : '  void e')
      code.push('})', 'return job.done')
    })
    code.blank()
    code.block('return {', () => {
      code.block('async run(action, input) {', () => {
        code.push('const outcome = await finish(app.session.start(action, input))')
        code.push('if (outcome.status !== ' + "'done'" + ') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)')
        if (m.hasDecisions) code.push('decided = STAGES[action] ?? decided')
        code.push(judging.length ? 'return OUTCOMES[action]?.(outcome.result) ?? {}' : 'return {}')
      }, '},')
      if (m.hasDecisions) {
        code.block('async decide(choice) {', () => {
          code.push("if (!pending) throw new Error('nothing is waiting for a decision')", 'const d = pending', 'pending = undefined')
          code.push("const outcome = await finish(app.session.resolve(d.id, { choice: choice as 'approve' | 'decline', fingerprint: d.fingerprint }))")
          code.push("if (outcome.status === 'failed') return { [decided]: outcome.retryable ? 'refused:changed' : 'refused' }", "if (outcome.status !== 'done') return { [decided]: 'stopped' }")
          code.push('const r = outcome.result as { declined?: boolean; moved?: string[]; failed?: { id: string; reason: string }[]; restored?: string[]; sent?: string[]; changed?: string[]; conflicts?: { id: string; reason: string }[] }')
          code.push("if (r.declined) return { [decided]: 'declined' }")
          code.block('return {', () => {
            code.push("...Object.fromEntries((r.moved ?? []).map((id) => [id, 'moved'])),", "...Object.fromEntries((r.restored ?? []).map((id) => [id, 'restored'])),", "...Object.fromEntries((r.sent ?? []).map((id) => [id, 'sent'])),", "...Object.fromEntries((r.changed ?? []).map((id) => [id, 'changed'])),", '...Object.fromEntries([...(r.failed ?? []), ...(r.conflicts ?? [])].map((f) => [f.id, f.reason])),')
          })
        }, '},')
      }
      if (records.length) {
        code.block('async records() {', () => {
          code.push('const out: Record<string, unknown> = {}')
          code.push(`const prefixes = [${records.map((r) => str(`${r}:`)).join(', ')}]`)
          code.block('for (const name of await env.fs.readDir(`${DATA}/data`)) {', () => {
            code.push("const entry = JSON.parse((await env.fs.readTextFile(`${DATA}/data/${name}`)) ?? 'null') as { key?: string; value?: { record?: unknown } } | null")
            code.push('const prefix = prefixes.find((p) => entry?.key?.startsWith(p))', 'if (entry?.key && prefix) out[entry.key.slice(prefix.length)] = entry.value?.record')
          })
          code.push('return out')
        }, '},')
      }
    })
  })
  const pre = "\n// The app as a behaviour case drives it (the test kit's format): actions by name, the pending decision answered, the records read back.\n// Used by test/cases.test.ts and, in a page, by src/browser-cases.ts.\n"
  return assemble(header, code.toString().replace(/\n{3,}/g, '\n\n'), [
    value(RT, 'createMemorySettingsStore'), type(RT, 'AppEvent'), type(RT, 'Decision'),
    value(KIT, 'outcomesOf'), type(KIT, 'CaseEnv'), type(KIT, 'CaseTarget'),
    value('./app.js', 'createApp'), value('./settings.js', 'settings'),
  ], pre)
}

/** test/cases.test.ts: every case file of the project through the case target. */
export function casesTestFile(header: string): string {
  return `${header}

// The behaviour cases of the design (cases/*.json, the test kit's format), run against this app in process with a scripted model.
// The same files can be run against any other target of the design, and must observe the same.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertCase, parseCase, runCase } from '@buildaharness/runtime/testkit'
import { describe, expect, it } from 'vitest'
import { createCaseTarget } from '../src/case-target.js'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../cases')
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()

describe('the cases of the design', () => {
  it.each(files)('%s', async (file) => {
    const c = parseCase(readFileSync(join(dir, file), 'utf8'))
    const observed = await runCase(c, createCaseTarget)
    assertCase(c, observed)
    expect(observed.unmatched).toEqual([])
  })
})
`
}

/** src/browser-cases.ts: the design's cases run in a page, one result per case. The Studio's "run all cases" calls this. */
export function browserCasesFile(header: string): string {
  return `${header}

// Runs behaviour cases against this app in the page, on in-memory files and a scripted model: no network, no key, nothing kept.

import { checkCase, parseCase, runCase, type Observed, type ScriptedModel } from '@buildaharness/runtime/testkit'
import { createCaseTarget } from './case-target.js'

export interface CaseResult {
  name: string
  ok: boolean
  /** What differed, one line each; empty when the case passed. */
  problems: string[]
}

export async function runCases(files: readonly { name: string; text: string }[]): Promise<CaseResult[]> {
  const out: CaseResult[] = []
  for (const f of files) {
    try {
      const c = parseCase(f.text)
      const observed = await runCase(c, createCaseTarget)
      const problems = checkCase(c.expect, observed)
      out.push({ name: f.name, ok: problems.length === 0, problems })
    } catch (error) {
      out.push({ name: f.name, ok: false, problems: [error instanceof Error ? error.message : String(error)] })
    }
  }
  return out
}

export type CaseObservation = { name: string; ok: true; observed: Observed } | { name: string; ok: false; problem: string }

/** Runs scenarios and says what happened in each, without comparing it with anything: the way to record what the app does now. With `options.model` (a `liveModel`) the answers are real ones; give a fresh model for each case. */
export async function observeCases(files: readonly { name: string; text: string }[], options: { model?: ScriptedModel } = {}): Promise<CaseObservation[]> {
  const out: CaseObservation[] = []
  for (const f of files) {
    try {
      out.push({ name: f.name, ok: true, observed: await runCase(parseCase(f.text), createCaseTarget, options.model ? { model: options.model } : {}) })
    } catch (error) {
      out.push({ name: f.name, ok: false, problem: error instanceof Error ? error.message : String(error) })
    }
  }
  return out
}
`
}

export function appTestFile(m: Model, actions: ActionCode[], header: string): string {
  const code = new Lines()
  code.push(
    "describe('the app', () => {",
    "  it('is named as the design says', () => {",
    `    expect(IDENTITY).toEqual({ id: ${str(m.d.identity.id)}, name: ${str(m.d.identity.name)}, version: ${str(m.d.identity.version)}, envPrefix: ${str(m.d.identity.envPrefix)}${m.d.identity.homepage ? `, homepage: ${str(m.d.identity.homepage)}` : ''}${m.d.identity.legacy ? `, legacy: ${JSON.stringify(m.d.identity.legacy)}` : ''} })`,
    '  })',
    '',
    "  it('has the actions of the design, each with the stop it declares', () => {",
    `    const { config } = settings.resolve(${rootsOf(m, "'/docs'")})`,
    `    const app = createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore()${m.hasModel ? ', client: scriptedModel([])' : ''} })`,
    '    const described = app.session.describe().actions',
    `    expect(described.map((a) => a.name).sort()).toEqual([${actions.map((a) => str(a.name)).sort().join(', ')}])`,
    `    expect(Object.fromEntries(described.map((a) => [a.name, a.stop]))).toEqual({ ${actions.map((a) => `${prop(a.name)}: ${str(a.stop)}`).join(', ')} })`,
    '  })',
    '',
    "  it('has the settings of the design, with their defaults and variables', () => {",
    `    expect([...settings.keys].sort()).toEqual([${Object.keys(m.d.settings).sort().map(str).join(', ')}])`,
  )
  for (const [key, s] of Object.entries(m.d.settings)) {
    if (s.env && !s.secret && s.type === 'string') {
      code.push(`    expect(settings.fromEnv({ ${prop(s.env)}: 'x' }, 'cli').values).toEqual({ ${prop(key)}: 'x' })`)
      break
    }
  }
  code.push('  })')
  if (m.hasFeatures) code.push(...featuresAppTests(m, actions, rootsOf(m, "'/docs'"), m.hasModel))
  code.push('})')
  const pre = '\n// The app must be what its design says.\n'
  return assemble(header, code.toString(), [
    value(RT, 'createMemorySettingsStore'),
    value(KIT, 'fakeFs'),
    value(KIT, 'scriptedModel'),
    value('vitest', 'describe'),
    value('vitest', 'expect'),
    value('vitest', 'it'),
    value('../src/app.js', 'createApp'),
    value('../src/features.js', 'FEATURES'),
    value('../src/identity.js', 'IDENTITY'),
    value('../src/settings.js', 'settings'),
  ], pre)
}

export function cliTestFile(m: Model, actions: ActionCode[], header: string): string {
  const d = m.d
  const rootSetting = [...m.ports.values()][0]?.port.root_setting
  const secret = Object.entries(d.settings).find(([, s]) => s.secret)
  const positive = Object.entries(d.settings).find(([, s]) => s.type === 'positive')
  // a design may have no actions at all (a library of stores and parts): the checks that start from an action are left out
  const first = actions[0]?.name
  const code = new Lines()
  code.push(
    "describe('the command line', () => {",
    '  let dir: string',
    '  let root: string',
    '  beforeEach(async () => {',
    `    dir = await mkdtemp(join(tmpdir(), ${str(`${d.identity.id}-cli-`)}))`,
    "    root = join(dir, 'folder')",
    '    await mkdir(root)',
    '  })',
    '  afterEach(async () => {',
    '    await rm(dir, { recursive: true, force: true })',
    '  })',
    '',
    '  const platform = (): Platform => ({',
    "    fs: nodeFsBackend({ privateRoots: [join(dir, 'data')] }),",
    "    dataDir: join(dir, 'data'),",
    "    settings: fileSettingsStore(join(dir, 'data', 'settings.json')),",
    "    configFile: join(dir, 'config', 'config.json'),",
    ...(m.hasModel ? ['    client: scriptedModel([]),'] : []),
    '  })',
    '',
    '  async function cli(argv: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {',
    '    const input = new PassThrough()',
    '    const output = new PassThrough()',
    "    let out = ''",
    '    input.end() // nobody to ask',
    "    output.on('data', (chunk: Buffer) => (out += chunk.toString()))",
    '    const code = await runCli({ argv, env, input, output, platform: platform() })',
    '    return { code, out }',
    '  }',
    '',
    "  it('shows help, the version and a clear error for what it does not know', async () => {",
    ...actions.map((a) => `    expect((await cli(['--help'])).out).toContain(${str(a.name)})`),
    `    expect(await cli(['--version'])).toEqual({ code: 0, out: ${str(`${d.identity.version}\n`)} })`,
    ...(first !== undefined ? [`    const bad = await cli([${str(first)}, '--no-such-option'])`, '    expect(bad.code).toBe(2)', "    expect(bad.out).toContain('Unknown option')"] : []),
    '    expect((await cli([])).code).toBe(2)',
    '  })',
  )
  if (rootSetting && first !== undefined) {
    code.push(
      '',
      "  it('says what is missing before it does anything', async () => {",
      `    const none = await cli([${str(first)}])`,
      '    expect(none.code).toBe(2)',
      "    expect(none.out).toContain('No folder is set')",
      `    await cli(['config', 'set', ${str(rootSetting)}, join(dir, 'nope')])`,
      `    expect((await cli([${str(first)}])).out).toContain('is not a folder')`,
      ...(positive && d.settings[positive[0]]!.env
        ? [`    await cli(['config', 'set', ${str(rootSetting)}, root])`, `    expect((await cli([${str(first)}], { ${prop(d.settings[positive[0]]!.env!)}: '0' })).out).toContain('above zero')`]
        : []),
      '  })',
    )
  }
  if (secret) {
    code.push(
      '',
      "  it('keeps settings in a file and masks a secret when it shows them', async () => {",
      `    expect((await cli(['config', 'set', ${str(secret[0])}, 'a-made-up-value-123'])).code).toBe(0)`,
      "    const shown = (await cli(['config', 'get'])).out",
      "    expect(shown).not.toContain('a-made-up-value-123')",
      `    expect(shown).toContain(${str(secret[0])})`,
      "    expect(await readFile(join(dir, 'config', 'config.json'), 'utf8')).toContain('a-made-up-value-123')",
      "    expect((await cli(['config', 'set', 'nothing', 'x'])).code).toBe(2)",
      '  })',
    )
  }
  const ruled = rulesTested(m)
  if (ruled.length && first !== undefined) {
    const r = ruled[0]!
    code.push(
      '',
      "  it('refuses to start on a saved configuration that breaks a rule of the design, and says what to change, but still lets it be shown and mended', async () => {",
      "    await mkdir(join(dir, 'config'), { recursive: true })",
      `    await writeFile(join(dir, 'config', 'config.json'), JSON.stringify(${JSON.stringify(r.patch)}))`,
      `    const refused = await cli([${str(first)}])`,
      '    expect(refused.code).toBe(2)',
      `    expect(refused.out).toContain(${str(r.message)})`,
      "    expect((await cli(['config', 'get'])).code).toBe(0)",
      '  })',
    )
  }
  if (m.hasFeatures) code.push(...featuresCliTests(m))
  code.push('})')
  const pre = '\n// The command line, over a real temporary folder and a scripted model.\n'
  return assemble(header, code.toString(), [
    value('node:fs/promises', 'mkdir'), value('node:fs/promises', 'mkdtemp'), value('node:fs/promises', 'readFile'), value('node:fs/promises', 'rm'), value('node:fs/promises', 'writeFile'),
    value('node:os', 'tmpdir'), value('node:path', 'join'), value('node:stream', 'PassThrough'),
    value('@buildaharness/app-node', 'fileSettingsStore'), value('@buildaharness/app-node', 'nodeFsBackend'),
    value(KIT, 'scriptedModel'),
    value('vitest', 'afterEach'), value('vitest', 'beforeEach'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
    value('../src/cli.js', 'runCli'), type('../src/ports.js', 'Platform'),
  ], pre)
}
