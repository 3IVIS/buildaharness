// What a design's `harness` becomes: src/harness.ts (the layers as the design names them, which switch wires which option of the harness run,
// the functions the app supplies for the layers that are model calls, the run options assembled from them, and one turn run through the
// harness with a checkpoint that a crash or a pause resumes from) and test/harness.test.ts. The `harness` stage of a turn calls `run`.
// Nothing is written for a design that has no `harness`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { KIT, RT, assemble, type SectionFile, type, value } from './section-support.js'
import { Lines, prop, str } from './text.js'

type Layers = NonNullable<AppDesign['harness']>['layers']

const hookOf = (l: Layers[string]): string => l.hook ?? l.option

/** The stage of a turn that runs the harness: after the reply is made, the turn is run through the layers once and the reports come back. */
export function harnessStage(code: Lines, id: string, steering = false, goalSync = false): void {
  code.block(`${prop(id)}: async (s) => {`, () => {
    code.push(
      'if (s.reply === undefined) return proceedTurn()',
      // the harness polls the steering channel at the end of each of its iterations: that is where a message sent during the turn is judged
      `${goalSync ? 'const outcome = ' : ''}await ports.harness.run({ sessionId: s.input.sessionId, objective: s.input.message, reply: s.reply, ...(s.classification ? { risk: s.classification.riskLevel } : {})${steering ? ', ...(steer ? { extra: { updateChannel: steer.channel as never } } : {})' : ''} })`,
      // the run's tasks go onto the goal the turn found: a goal whose tasks all finished is done
      ...(goalSync ? ["if (s.goalThreadId && outcome.status === 'completed') await ports.goals.syncThread(s.input.sessionId, s.goalThreadId, outcome.result.initResult.taskGraph.tasks as never)"] : []),
      'return proceedTurn()',
    )
  }, '},')
}

export function harnessFile(d: Pick<AppDesign, 'harness'>, header: string): string {
  const h = d.harness!
  const entries = Object.entries(h.layers)
  const hooked = entries.filter(([, l]) => l.shape === 'hook')
  const code = new Lines()
  code.push('/** The layers of the harness, as the design names them: the option of the run each one sets, the switch that decides it and how. */')
  code.block('export const HARNESS_LAYERS = {', () => {
    for (const [name, l] of entries) code.push(`${prop(name)}: { option: ${str(l.option)}, shape: ${str(l.shape)}${l.feature ? `, feature: ${str(l.feature)}` : ''}${l.shape === 'hook' ? `, hook: ${str(hookOf(l))}` : ''} },`)
  }, '} as const')
  code.blank()
  code.push(`/** The records store that keeps a run's checkpoint and its resume attempts. */`, `export const HARNESS_CHECKPOINT_STORE = ${str(h.checkpoint.records)}`, `export const HARNESS_MAX_STEPS = ${h.max_steps ?? 15}`, '')
  code.push('/** The criterion a turn is judged against when nothing more specific is known. */', "export const DEFAULT_CRITERION = 'Respond helpfully, accurately, and safely to the user request.'", '')
  code.push('export type HarnessRunOptions = ReturnType<HarnessTurnParams[\'options\']>', '')
  if (hooked.length) {
    code.push('/** What the app supplies for the layers that are model calls: each is a function that makes the hook, called only while the layer\'s switch is on. */')
    code.block('export interface HarnessHooks {', () => {
      const seen = new Set<string>()
      for (const [, l] of hooked) {
        const hook = hookOf(l)
        if (seen.has(hook)) continue
        seen.add(hook)
        code.push(`${prop(hook)}: () => NonNullable<HarnessRunOptions[${str(l.option)}]>`)
      }
    })
    code.blank()
  } else code.push('export type HarnessHooks = Record<string, never>', '')
  code.push('export type HarnessTurnRisk = \'LOW\' | \'MEDIUM\' | \'HIGH\'', '')
  code.push('/** The options of one run: the layers wired from their switches, the one task of the turn, and what the app adds. A layer that is off leaves its option unset, which the harness reads as not wired. */')
  code.block('export function harnessOptions(featureOn: (id: SwitchId) => boolean, hooks: Partial<HarnessHooks>, objective: string, risk: HarnessTurnRisk = \'LOW\', extra: Partial<HarnessRunOptions> = {}): HarnessRunOptions {', () => {
    code.push(
      'const o = harnessOptionsBuilder<HarnessRunOptions>()',
      'const hook = (name: keyof HarnessHooks): (() => unknown) => {',
      '  const make = hooks[name]',
      '  if (!make) throw new Error(`the app has no function for the harness layer "${String(name)}"`)',
      '  return make as () => unknown',
      '}',
    )
    code.block('return o.assemble([', () => {
      code.push(
        "o.set('initialTasks', [{ id: 'respond', description: objective, status: 'PENDING', risk_level: risk, depends_on: [], parallel_write_domains: [], abstraction_level: 0, assigned_strategy: null }] as HarnessRunOptions['initialTasks']),",
        "o.set('max_steps', HARNESS_MAX_STEPS),",
      )
      for (const [, l] of entries) {
        const on = l.feature ? `featureOn(${str(l.feature)})` : 'true'
        const option = str(l.option)
        if (l.shape === 'hook') code.push(`o.gated(${option} as never, ${on}, () => hook(${str(hookOf(l))} as never)() as never),`)
        else if (l.shape === 'skip') code.push(`o.flag(${option} as never, !${on}),`)
        else code.push(`o.flag(${option} as never, ${on}),`)
      }
      code.push('o.group(true, () => extra),')
    }, '])')
  }, '}')
  code.blank()
  code.push(
    '/** What the app gives the harness: where a run is kept, the features that wire its layers, and the functions for the layers that are model calls. */',
    'export interface HarnessPorts {',
    '  records: MemoryAdapter',
    '  features: Features',
    '  hooks: Partial<HarnessHooks>',
    '  /** For a test or a host that wraps the harness. */',
    '  runtime?: HarnessTurnParams[\'runtime\']',
    ...(h.recovery ? ['  /** A checkpoint failed to resume too often in a row and was dropped: the turn starts fresh. */', '  onDiscarded?: (sessionId: string, failedAttempts: number) => void'] : []),
    '}',
    '',
    '/** What the turn gives a run: whose turn, what was asked, the reply that was made (the run has nothing to do but account for it). */',
    'export interface HarnessRunInput {',
    '  sessionId: string',
    '  objective: string',
    '  reply: string',
    '  risk?: string',
    '  successCriteria?: string[]',
    '  extra?: Partial<HarnessRunOptions>',
    '}',
    '',
  )
  code.block('export function createHarness(ports: HarnessPorts) {', () => {
    code.push(
      'const riskOf = (risk: string | undefined): HarnessTurnRisk => (risk === \'LOW\' || risk === \'MEDIUM\' || risk === \'HIGH\' ? risk : risk === undefined ? \'LOW\' : \'HIGH\')',
      'const stores = { checkpointStore: ports.records, memory: ports.records }',
      '',
      '/** Runs the turn through the harness, or resumes the run a crash or a pause left behind (the checkpoint is kept in the design\'s store). */',
      'async function run(input: HarnessRunInput): Promise<HarnessTurnOutcome> {',
      '  const set = await loadFeatureSet(ports.features)',
      '  return runHarnessTurn({',
      '    ...stores,',
      '    sessionId: input.sessionId,',
      '    objective: input.objective,',
      '    successCriteria: input.successCriteria ?? [DEFAULT_CRITERION],',
      '    options: () => harnessOptions(set.featureOn, ports.hooks, input.objective, riskOf(input.risk), input.extra),',
      '    proposer: () => input.reply,',
      '    ...(ports.runtime ? { runtime: ports.runtime } : {}),',
      ...(h.recovery ? ['    ...(ports.onDiscarded ? { onCheckpointDiscarded: (failedAttempts: number) => ports.onDiscarded!(input.sessionId, failedAttempts) } : {}),'] : []),
      '  })',
      '}',
      '',
      '/** Drops the paused run of a session, so that the next turn starts fresh. */',
      'const discard = (sessionId: string): Promise<void> => discardPausedHarnessRun(stores, sessionId)',
      '',
      ...(h.recovery
        ? [
            '/** What a crash left behind for a session: whether a checkpoint is kept, where the run stood, and how many resumes in a row failed. Changes nothing. */',
            'const status = (sessionId: string): Promise<HarnessTurnStatus> => harnessTurnStatus(stores, sessionId)',
            '',
            '/** Drops a stuck run: its checkpoint and its failed-resume count. Nothing is dropped when nothing is kept. */',
            'const clear = (sessionId: string) => clearHarnessTurn(stores, sessionId)',
            '',
            'return { run, discard, status, clear }',
          ]
        : ['return { run, discard }']),
    )
  }, '}')
  code.blank()
  code.push('export type Harness = ReturnType<typeof createHarness>')
  return assemble(header, code.toString(), [
    value(RT, 'discardPausedHarnessRun'), value(RT, 'harnessOptionsBuilder'), value(RT, 'runHarnessTurn'), value(RT, 'harnessTurnStatus'), value(RT, 'clearHarnessTurn'),
    type(RT, 'HarnessTurnStatus'), type(RT, 'Features'), type(RT, 'HarnessTurnOutcome'), type(RT, 'HarnessTurnParams'), type(RT, 'MemoryAdapter'),
    value('./features.js', 'loadFeatureSet'), type('./features.js', 'SwitchId'),
  ])
}

export function harnessTestFile(d: Pick<AppDesign, 'harness'>, header: string): string {
  const h = d.harness!
  const entries = Object.entries(h.layers)
  const code = new Lines()
  const hooked = [...new Set(entries.filter(([, l]) => l.shape === 'hook').map(([, l]) => hookOf(l)))]
  code.block("describe('harness', () => {", () => {
    code.push(
      "const on = (ids: string[]) => (id: string): boolean => ids.includes(id)",
      `const hooks = { ${hooked.map((hook) => `${prop(hook)}: () => (() => undefined) as never`).join(', ')} } as never`,
    )
    code.block("it('wires a layer from its switch: a hook only while the switch is on, a skip while it is off, an enable while it is on', () => {", () => {
      const all = [...new Set(entries.flatMap(([, l]) => (l.feature ? [l.feature] : [])))]
      code.push(
        `const all = ${JSON.stringify(all)}`,
        "const wired = harnessOptions(on(all) as never, hooks, 'hi') as Record<string, unknown>",
        "const none = harnessOptions(on([]) as never, hooks, 'hi') as Record<string, unknown>",
      )
      for (const [, l] of entries) {
        const opt = str(l.option)
        if (l.shape === 'hook') code.push(`expect(typeof wired[${opt}]).toBe('function')`, l.feature ? `expect(none[${opt}]).toBeUndefined()` : `expect(typeof none[${opt}]).toBe('function')`)
        else if (l.shape === 'skip') code.push(`expect(wired[${opt}]).toBeUndefined()`, `expect(none[${opt}]).toBe(true)`)
        else code.push(`expect(wired[${opt}]).toBe(true)`, `expect(none[${opt}]).toBeUndefined()`)
      }
      code.push("expect((wired.initialTasks as { id: string }[]).map((t) => t.id)).toEqual(['respond'])", 'expect(wired.max_steps).toBe(HARNESS_MAX_STEPS)')
    }, '})')
    if (hooked.length) {
      code.block("it('a layer that is on and has no function from the app is refused, saying which', () => {", () => {
        const [, l] = entries.find(([, x]) => x.shape === 'hook')!
        code.push(`expect(() => harnessOptions(on(${JSON.stringify(l.feature ? [l.feature] : [])}) as never, {}, 'hi')).toThrow(${str(hookOf(l))})`)
      }, '})')
    }
    code.block("it('runs a turn through the harness and leaves no checkpoint behind; the layers it ran are reported', async () => {", () => {
      code.push(
        'const records = new InMemoryAdapter()',
        'const harness = createHarness({ records, features: createAppFeatures(createMemorySettingsStore(), {}), hooks: hooks })',
        "const outcome = await harness.run({ sessionId: 's1', objective: 'hello', reply: 'hi there' })",
        "expect(outcome.status).toBe('completed')",
        'expect(outcome.layerActivity.length).toBeGreaterThan(0)',
        "expect(await records.get('harness-checkpoint:turn:s1')).toBeUndefined()",
        "expect(await records.get('resume-attempts:s1')).toBeUndefined()",
      )
    }, '})')
    if (h.recovery) {
      code.blank()
      code.block("it('looks at the run a crash left behind without changing it, and drops it on request', async () => {", () => {
        code.push(
          'const records = new InMemoryAdapter()',
          'const harness = createHarness({ records, features: createAppFeatures(createMemorySettingsStore(), {}), hooks })',
          "expect(await harness.status('s1')).toEqual({ present: false, stepsUsed: undefined, currentNode: undefined, failedResumeAttempts: 0 })",
          "await records.set('resume-attempts:s1', 1)",
          "expect((await harness.status('s1')).failedResumeAttempts).toBe(1)",
          "expect(await harness.clear('s1')).toEqual({ cleared: false })",
          "expect(await records.get('resume-attempts:s1')).toBeUndefined()",
        )
      }, '})')
    }
  }, '})')
  return assemble(header, code.toString(), [
    value('../src/harness.js', 'createHarness'), value('../src/harness.js', 'harnessOptions'), value('../src/harness.js', 'HARNESS_MAX_STEPS'), value('../src/features.js', 'createAppFeatures'),
    value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'InMemoryAdapter'), value(RT, 'createMemorySettingsStore'), value(KIT, 'fakeFs'),
  ].filter((c) => c.name !== 'fakeFs'))
}

/** The files of a design's harness; none for a design without. */
export function harnessFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.harness) return []
  return [
    { path: 'src/harness.ts', content: harnessFile(d, header) },
    { path: 'test/harness.test.ts', content: harnessTestFile(d, header) },
  ]
}
