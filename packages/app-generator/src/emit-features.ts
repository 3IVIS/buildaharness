// What a design's `features` become: src/features.ts (the definitions, the resolved set, the gate an action puts in front of itself, the
// text of the `features` command), the README section, and the parts of the generated tests that check them. Nothing here is written for
// a design that has none.
import type { DesignFeature } from '@buildaharness/flow-spec/design'
import type { ActionCode } from './flow.js'
import type { Model } from './model.js'
import { Lines, importsUsed, oneLine, prop, str, type ImportCandidate } from './text.js'

const RUNTIME = '@buildaharness/runtime'

/** The features an action needs, from the design (an action or a custom action). */
export const neededFeatures = (m: Model, name: string): string[] => m.d.actions[name]?.needs_features ?? m.d.custom_actions?.[name]?.needs_features ?? []

const literal = (f: DesignFeature): string => {
  const parts = [`id: ${str(f.id)}`, `description: ${str(f.description)}`, `kind: ${str(f.kind)}`]
  if (f.default !== undefined) parts.push(`default: ${typeof f.default === 'string' ? str(f.default) : String(f.default)}`)
  if (f.choices) parts.push(`choices: [${f.choices.map(str).join(', ')}]`)
  if (f.min !== undefined) parts.push(`min: ${f.min}`)
  if (f.max !== undefined) parts.push(`max: ${f.max}`)
  if (f.min_exclusive) parts.push('minExclusive: true')
  if (f.integer) parts.push('integer: true')
  parts.push(`who: ${str(f.who)}`)
  if (f.requires?.length) parts.push(`requires: [${f.requires.map(str).join(', ')}]`)
  if (f.caution) parts.push(`caution: ${str(f.caution)}`)
  if (f.locked) parts.push('locked: true')
  if (f.env) parts.push(`env: ${str(f.env)}`)
  if (f.requires_policy === 'warn') parts.push('requiresWarn: true')
  if (f.follows) parts.push(`follows: ${str(f.follows)}`)
  return `{ ${parts.join(', ')} },`
}

const HELPERS = `/** What a value is called on the command line and in a listing. */
const shown = (value: FeatureValue): string => (typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value))

/** One feature per block: its value and where that came from, what it is, the caution, and why it cannot be changed now. */
export function featureLines(rows: readonly FeatureRow[]): string[] {
  const width = Math.max(0, ...rows.map((r) => r.id.length))
  return rows.flatMap((r) => [
    \`  \${r.id.padEnd(width)}  \${shown(r.value)}  (\${r.source}\${r.source === 'default' ? '' : \`; default \${shown(r.default)}\`})\${r.locked ? ' locked' : ''}\`,
    \`      \${r.description}\`,
    ...(r.caution ? [\`      Caution: \${r.caution}\`] : []),
    ...(r.reason && !r.locked ? [\`      \${r.reason}\`] : []),
    ...(r.why ? [\`      \${r.why}\`] : []),
  ])
}

/** Makes an action refuse, saying why, while a feature it needs is off. */
export function needing<I, R>(action: string, features: Features, ids: readonly SwitchId[], spec: ActionSpec<I, R>): ActionSpec<I, R> {
  return {
    ...spec,
    async run(input, ctx) {
      const rows = await features.settings()
      for (const id of ids) {
        const row = rows.find((r) => r.id === id)
        if (row?.value !== true) throw new AppActionError(\`The action "\${action}" needs the feature "\${id}", which is off. \${row?.why ?? \`Turn it on with: \${IDENTITY.id} features on \${id}\`}\`)
      }
      return spec.run(input, ctx)
    },
  }
}

const USAGE = \`Usage: \${IDENTITY.id} features list | on <id> | off <id> | set <id> <value> | reset [id]\`

/** The \`features\` command: what to print and the exit code (0 done, 2 refused or not understood). */
export async function featuresCommand(features: Features, words: string[]): Promise<{ code: number; lines: string[] }> {
  const [verb, id, ...rest] = words
  const refused = (reason: string): { code: number; lines: string[] } => ({ code: 2, lines: [reason] })
  const change = (result: Awaited<ReturnType<Features['set']>>): { code: number; lines: string[] } =>
    result.ok ? { code: 0, lines: [\`\${result.state.id} is \${shown(result.state.value)}.\`, ...result.notes] } : refused(result.reason)
  if (verb === 'list' && id === undefined) return { code: 0, lines: featureLines(await features.settings()) }
  if ((verb === 'on' || verb === 'off') && id !== undefined && rest.length === 0) return change(await features.set(id, verb))
  if (verb === 'set' && id !== undefined && rest.length > 0) return change(await features.set(id, rest.join(' ')))
  if (verb === 'reset' && rest.length === 0) {
    const result = await features.reset(id)
    return result.ok ? { code: 0, lines: [result.cleared.length ? \`Back to the default: \${result.cleared.join(', ')}.\` : 'Nothing to reset.'] } : refused(result.reason)
  }
  return refused(USAGE)
}`

export function featuresFile(m: Model, header: string): string {
  const features = m.features
  const code = new Lines()
  code.push('/** The design\'s features, as it says them. */')
  code.block('export const FEATURES = [', () => features.forEach((f) => code.push(literal(f))), '] as const satisfies readonly FeatureDef[]')
  code.blank()
  code.push(
    'export type FeatureId = (typeof FEATURES)[number][\'id\']',
    "export type SwitchId = Extract<(typeof FEATURES)[number], { kind: 'switch' }>['id']",
    "export type ModeId = Extract<(typeof FEATURES)[number], { kind: 'mode' }>['id']",
    "export type BudgetId = Extract<(typeof FEATURES)[number], { kind: 'budget' }>['id']",
    '',
    "/** The features over the app's settings store. `env` is the operator's environment: a variable there pins a feature. */",
    'export function createAppFeatures(store: SettingsStore, env: Readonly<Record<string, string | undefined>> = {}): Features {',
    '  return createFeatures({ defs: FEATURES, store, env })',
    '}',
    '',
    '/** The features as they resolve now, read by id without waiting. Load it where a decision is made, not once at start: a choice can change. */',
    'export interface FeatureSet {',
    '  states: readonly FeatureState[]',
    '  featureOn(id: SwitchId): boolean',
    '  featureMode(id: ModeId): string',
    '  featureBudget(id: BudgetId): number',
    '}',
    '',
    'export async function loadFeatureSet(features: Features): Promise<FeatureSet> {',
    '  const states = await features.states()',
    '  return { states, featureOn: (id) => featureOn(states, id), featureMode: (id) => featureMode(states, id), featureBudget: (id) => featureBudget(states, id) }',
    '}',
    '',
    'export { featureBudget, featureMode, featureOn }',
    '',
    HELPERS,
  )
  const candidates: ImportCandidate[] = [
    { module: RUNTIME, name: 'AppActionError' },
    { module: RUNTIME, name: 'createFeatures' },
    { module: RUNTIME, name: 'featureBudget' },
    { module: RUNTIME, name: 'featureMode' },
    { module: RUNTIME, name: 'featureOn' },
    ...['ActionSpec', 'FeatureDef', 'FeatureRow', 'FeatureState', 'FeatureValue', 'Features', 'SettingsStore'].map((name): ImportCandidate => ({ module: RUNTIME, name, type: true })),
    { module: './identity.js', name: 'IDENTITY' },
  ]
  const imports = importsUsed(code.toString(), candidates).render()
  return `${header}\n\n${imports}\n\n${code.toString()}\n`
}

// -- README --------------------------------------------------------------------------------------------------------------------

export function featuresReadme(m: Model, actions: ActionCode[]): string[] {
  const row = (cells: string[]): string => `| ${cells.map((c) => oneLine(c).replace(/\|/g, '\\|')).join(' | ')} |`
  const lines = ['## Features', '', 'Features are switches, modes and numbers the design names. The value of one is the operator\'s environment variable if that is set, else the choice a person saved, else the default. A switch is off unless its default is on.', '']
  lines.push('```', 'node dist/main.js features list', 'node dist/main.js features on <id>', 'node dist/main.js features off <id>', 'node dist/main.js features set <id> <value>', 'node dist/main.js features reset [id]', '```', '')
  lines.push(row(['feature', 'kind', 'default', 'who', 'environment variable', 'needs', 'what it is']), row(['---', '---', '---', '---', '---', '---', '---']))
  for (const f of m.features) {
    const kind = f.kind === 'mode' ? `mode: ${(f.choices ?? []).join(' / ')}` : f.kind === 'budget' ? `${f.max === undefined ? `number above ${f.min}` : `number ${f.min} to ${f.max}`}${f.integer ? ', whole' : ''}` : 'switch'
    const fallback = f.default === undefined ? 'off' : typeof f.default === 'boolean' ? (f.default ? 'on' : 'off') : String(f.default)
    lines.push(row([`\`${f.id}\`${f.locked ? ' (locked)' : ''}`, kind, fallback, f.who === 'operator' ? 'operator' : 'user', f.env ? `\`${f.env}\`` : '', (f.requires ?? []).map((r) => `\`${r}\``).join(', '), `${f.description}${f.caution ? ` Caution: ${f.caution}` : ''}`]))
  }
  lines.push('')
  lines.push('An operator feature can be changed only through its environment variable; a locked one never. A feature that needs another switch cannot be turned on while that one is off. A choice is saved in the app\'s settings store (`~/.buildaharness/' + m.d.identity.id + '/data/settings.json`), under the key `features`.', '')
  const warns = m.features.filter((f) => f.requires_policy === 'warn')
  if (warns.length) lines.push(`A feature that says \`requires_policy: warn\` (${warns.map((f) => `\`${f.id}\``).join(', ')}) keeps its value while a switch it needs is off, and the listing says it does nothing.`, '')
  const followers = m.features.filter((f) => f.follows)
  if (followers.length) lines.push(`A feature that follows another (${followers.map((f) => `\`${f.id}\` follows \`${f.follows}\``).join(', ')}) has no switch of its own: it is on exactly when that one is.`, '')
  const gated = actions.filter((a) => neededFeatures(m, a.name).length)
  if (gated.length) {
    lines.push('Actions that need a feature refuse, with the reason, while it is off:', '')
    for (const a of gated) lines.push(`- \`${a.name}\` needs the feature ${neededFeatures(m, a.name).map((f) => `\`${f}\``).join(', ')}.`)
    lines.push('')
  }
  lines.push('Code reads a feature with `featureOn`, `featureMode` and `featureBudget` of `src/features.ts` (`loadFeatureSet(app.features)` gives the current values). What a feature does is yours to write; the design only says what it is.', '')
  return lines
}

// -- generated tests -----------------------------------------------------------------------------------------------------------

const plain = (f: DesignFeature): boolean => f.who === 'user' && !f.locked && !f.requires?.length && !f.follows
const defaultOf = (f: DesignFeature): string | number | boolean => (f.default !== undefined ? f.default : f.kind === 'switch' ? false : (f.choices?.[0] ?? f.min ?? 0))
/** A value, as typed, that differs from the feature's default. */
const otherValue = (f: DesignFeature): string => {
  if (f.kind === 'switch') return defaultOf(f) === true ? 'off' : 'on'
  if (f.kind === 'mode') return f.choices!.find((c) => c !== defaultOf(f)) ?? f.choices![0]!
  if (f.max === undefined) return String(Number(defaultOf(f)) + 1)
  return String(defaultOf(f) === f.max ? f.min : f.max)
}

/** The tests inside the command line test: the `features` command against what the design says. */
export function featuresCliTests(m: Model): string[] {
  const out: string[] = []
  const all = m.features
  const free = all.find((f) => plain(f) && !f.env)
  const locked = all.find((f) => f.locked)
  const pinned = all.find((f) => f.env && !f.locked && f.kind === 'switch' && !f.requires?.length && !f.follows)
  const needing = all.find((f) => f.kind === 'switch' && f.who === 'user' && !f.locked && !f.follows && f.requires_policy !== 'warn' && !f.env && defaultOf(f) !== true && f.requires?.length === 1 && all.find((r) => r.id === f.requires![0])!.kind === 'switch' && plain(all.find((r) => r.id === f.requires![0])!) && !all.find((r) => r.id === f.requires![0])!.env && defaultOf(all.find((r) => r.id === f.requires![0])!) !== true)
  out.push('', "  it('lists the features, and refuses what the design does not let a person change', async () => {")
  out.push('    const list = await cli([' + "'features', 'list'" + '])', '    expect(list.code).toBe(0)')
  for (const f of all) out.push(`    expect(list.out).toContain(${str(f.id)})`)
  out.push("    expect((await cli(['features'])).code).toBe(2)", "    const unknown = await cli(['features', 'on', 'no-such-feature'])", '    expect(unknown.code).toBe(2)', "    expect(unknown.out).toContain('is not a feature')")
  if (free) {
    out.push(
      `    expect((await cli(['features', 'set', ${str(free.id)}, ${str(otherValue(free))}])).code).toBe(0)`,
      "    expect((await cli(['features', 'list'])).out).toContain('(user;')",
      `    expect((await cli(['features', 'reset', ${str(free.id)}])).code).toBe(0)`,
      "    expect((await cli(['features', 'list'])).out).not.toContain('(user;')",
    )
  }
  if (locked) {
    out.push(`    const locked = await cli(['features', 'set', ${str(locked.id)}, ${str(locked.kind === 'switch' ? (defaultOf(locked) === true ? 'off' : 'on') : otherValue(locked))}])`, '    expect(locked.code).toBe(2)', "    expect(locked.out).toContain('locked')")
  }
  if (pinned) {
    const on = defaultOf(pinned) === true ? '0' : '1'
    out.push(
      `    const pinned = await cli(['features', 'list'], { ${prop(pinned.env!)}: ${str(on)} })`,
      `    expect(pinned.out).toMatch(/${pinned.id.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\s+${on === '1' ? 'on' : 'off'}\\s+\\(pinned;/)`,
      `    const refused = await cli(['features', 'set', ${str(pinned.id)}, ${str(on === '1' ? 'off' : 'on')}], { ${prop(pinned.env!)}: ${str(on)} })`,
      '    expect(refused.code).toBe(2)',
      `    expect(refused.out).toContain(${str(pinned.env!)})`,
      // a word that is not clearly on never switches something on
      ...(defaultOf(pinned) === true ? [] : [`    expect((await cli(['features', 'list'], { ${prop(pinned.env!)}: 'maybe' })).out).toMatch(/${pinned.id.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\s+off\\s+\\(pinned;/)`]),
    )
  }
  const operator = all.find((f) => f.who === 'operator' && !f.locked && !f.follows)
  if (operator) {
    out.push(`    const operator = await cli(['features', 'set', ${str(operator.id)}, ${str(otherValue(operator))}])`, '    expect(operator.code).toBe(2)', `    expect(operator.out).toContain(${str(operator.env ?? '')})`)
  }
  if (needing) {
    const need = all.find((r) => r.id === needing.requires![0])!
    out.push(
      `    const early = await cli(['features', 'on', ${str(needing.id)}])`,
      '    expect(early.code).toBe(2)',
      `    expect(early.out).toContain(${str(`needs "${need.id}" on first`)})`,
      `    expect((await cli(['features', 'on', ${str(need.id)}])).code).toBe(0)`,
      `    expect((await cli(['features', 'on', ${str(needing.id)}])).code).toBe(0)`,
    )
  }
  out.push('  })')
  return out
}

/** Tests of the app: the features it has, and an action that needs one refusing while it is off. */
export function featuresAppTests(m: Model, actions: ActionCode[], rootsAll: string, hasModel: boolean): string[] {
  const out: string[] = []
  out.push('', "  it('has the features of the design, as it says them', async () => {")
  out.push(`    expect(FEATURES.map((f) => f.id)).toEqual([${m.features.map((f) => str(f.id)).join(', ')}])`)
  out.push(`    const { config } = settings.resolve(${rootsAll})`)
  out.push(`    const app = createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore(), env: {}${hasModel ? ', client: scriptedModel([])' : ''} })`)
  out.push('    const rows = await app.features.settings()', '    expect(rows.map((r) => r.id)).toEqual(FEATURES.map((f) => f.id))')
  out.push('    for (const r of rows) {', "      expect(r.source).toBe('default')", '      expect(r.value).toBe(r.default)', '    }')
  out.push('  })')
  for (const a of actions) {
    const needs = neededFeatures(m, a.name)
    if (!needs.length) continue
    const required = (m.d.custom_actions?.[a.name]?.input.required ?? ((m.d.actions[a.name]?.flow.nodes as unknown as { type: string; output_schema?: { required?: string[] } }[] | undefined)?.find((n) => n.type === 'input')?.output_schema?.required ?? []))
    if (required.length) continue
    out.push('', `  it(${str(`refuses ${a.name} while ${needs[0]} is off`)}, async () => {`)
    out.push(`    const { config } = settings.resolve(${rootsAll})`)
    out.push(`    const app = createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore(), env: {}${hasModel ? ', client: scriptedModel([])' : ''} })`)
    out.push(`    const outcome = await app.session.start(${str(a.name)}, {}).done`, "    expect(outcome.status).toBe('failed')", `    expect(outcome.status === 'failed' ? outcome.message : '').toContain(${str(`needs the feature "${needs[0]}"`)})`, '  })')
  }
  return out
}
