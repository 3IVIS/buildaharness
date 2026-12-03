// @vitest-environment node
// The sections of a design that say what a chat assistant is made of: `loops`, `memory`, `plans` and `goals`, `turn`, `commands`. For each, a
// small design whose generated project typechecks, builds and passes its own tests (scripted models, in-memory stores); the validator's refusals
// with the design path; exports refuse a design that uses one; and a design without them comes out as it did.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateFromFile, generateProject, loadCatalogue, writeProject, type GeneratedFile } from '../src/index.js'
import { documentCases, documentDesign, type Design } from './designs.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const FIXTURES = join(REPO, 'packages/app-generator/test/fixtures')
const problem = libraryProblem()
const load = async (name: string, file: string): Promise<Design> => JSON.parse(await readFile(join(FIXTURES, name, file), 'utf8'))
const refusal = (d: Design): string => {
  try {
    generateProject(d, { cases: [] })
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

async function runProject(files: GeneratedFile[], tests: string[]): Promise<void> {
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-sections-')), 'project')
  try {
    await writeProject(files, dir)
    await linkWorkspaceLibraries(dir)
    expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
    const ran = await vitest(dir)
    expect(ran.code, ran.out).toBe(0)
    for (const t of tests) expect(ran.out).toContain(t)
  } finally {
    await rm(dirname(dir), { recursive: true, force: true })
  }
}

const generated = async (name: string, file: string): Promise<GeneratedFile[]> => (await generateFromFile(join(FIXTURES, name, file))).files
const text = (files: GeneratedFile[], path: string): string => files.find((f) => f.path === path)!.content

describe('loops', () => {
  it('writes the tool definitions, the loop and its tests, with the loop\'s gate and limits as the design says', async () => {
    const files = await generated('loops', 'loops-demo.app.json')
    const loops = text(files, 'src/loops.ts')
    expect(loops).toContain('export const CHAT_LOOP: LoopDef')
    expect(loops).toContain("tools: ['read_note', 'fetch_page', 'add_reminder', 'recall_notes']")
    expect(loops).toContain('maxSteps: 4')
    expect(loops).toContain("controlState: 'live-control'")
    expect(loops).toContain('export function runChatLoop(')
    expect(loops).toContain('export function resumeChatLoop(')
    expect(loops).toContain('"required":["name"]')
    expect(files.map((f) => f.path)).toContain('test/loops.test.ts')
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests', async () => {
    await runProject(await generated('loops', 'loops-demo.app.json'), ['loops.test.ts  (4 tests)'])
  })

  it.skipIf(problem)('holds a staged call for approval and carries on after the answer (generated test of the pause)', async () => {
    const d = documentDesign()
    delete d.cases
    d.tools = {
      read_note: { effect: 'read', harness_class: 'read', input: { type: 'object', properties: { name: { type: 'string' } } } },
      move_notes: { effect: 'outward', harness_class: 'write', stage: { decision: 'move' } },
    }
    d.records.loopPending = { persist: true }
    d.loops = { chat: { system: 'Help with notes.', tools: ['read_note', 'move_notes'], max_steps: 3, gate: {}, pause: { records: 'loopPending' } } }
    const files = generateProject(d, { cases: documentCases() })
    expect(text(files, 'test/loops.test.ts')).toContain('is held for approval')
    await runProject(files, ['loops.test.ts'])
  })

  it('refuses what a loop cannot do, with the design path', () => {
    const base = async (): Promise<Design> => load('loops', 'loops-demo.app.json')
    return (async () => {
      const unknown = await base()
      unknown.loops.chat.tools.push('ghost')
      expect(refusal(unknown)).toContain('loops.chat.tools[4]: "ghost" is not one of the design\'s tools')
      const bare = await base()
      bare.tools.save = { effect: 'outward', harness_class: 'write', stage: { decision: 'move' } }
      expect(refusal(bare)).toContain('tools.save.stage.decision: "move"')
      const doc = documentDesign()
      doc.tools = { move_notes: { effect: 'outward', harness_class: 'write', stage: { decision: 'move' } } }
      doc.loops = { chat: { system: 's', tools: ['move_notes'], max_steps: 2, pause: { records: 'needs_action' } } }
      expect(refusal(doc)).toContain('loops.chat.gate: the loop has an outward tool')
      doc.loops.chat.gate = {}
      expect(refusal(doc)).toContain('loops.chat.pause.records: "needs_action" is not in records')
      delete doc.loops.chat.pause
      expect(refusal(doc)).toContain('loops.chat.pause: a tool of this loop is held for approval')
      const feature = await base()
      feature.loops.chat.gate.control_state = 'nope'
      expect(refusal(feature)).toContain('loops.chat.gate.control_state: "nope" is not a feature of the design')
      const volatile = await base()
      volatile.records.loopPending.persist = false
      expect(refusal(volatile)).toContain('loops.chat.pause.records')
      const noTools = await base()
      delete noTools.tools
      expect(refusal(noTools)).toContain("loops: a loop calls the design's `tools`")
    })()
  })
})

describe('memory', () => {
  it('writes the memory of the design: its defaults are the memory flags\' own', async () => {
    const files = await generated('memory', 'memory-demo.app.json')
    const memory = text(files, 'src/memory.ts')
    expect(memory).toContain("store: 'facts'")
    expect(memory).toContain("writeModeFeature: 'memory-write-mode'")
    expect(memory).toContain('budgetChars: 1000')
    expect(memory).toContain('export const createMemoryDigests')
    expect(memory).toContain('new FactReviewTrigger(() => 3)')
    // not given: the write gate and the audit log are off, and the mode is staged
    const d = await load('memory', 'memory-demo.app.json')
    delete d.memory.write_mode_feature
    delete d.memory.write_gate
    delete d.memory.audit_log
    delete d.memory.budget_chars
    const plain = text(generateProject(d, { cases: [] }), 'src/memory.ts')
    expect(plain).toContain("writeMode: 'staged'")
    expect(plain).toContain('writeGate: false')
    expect(plain).toContain('auditLog: false')
    expect(plain).toContain('budgetChars: 4000')
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests', async () => {
    await runProject(await generated('memory', 'memory-demo.app.json'), ['memory.test.ts  (7 tests)'])
  })

  it.skipIf(problem)('with no features at all, the plain defaults also pass their own tests', async () => {
    const d = await load('memory', 'memory-demo.app.json')
    d.features = d.features.filter((f: { id: string }) => f.id.startsWith('episodic') || f.id === 'memory-reviewer')
    d.memory = { store: 'facts', write_mode: 'user_only', digest: d.memory.digest, reviewer: d.memory.reviewer }
    await runProject(generateProject(d, { cases: [] }), ['memory.test.ts'])
  })

  it('refuses what memory cannot do', async () => {
    const d = await load('memory', 'memory-demo.app.json')
    d.memory.digest.feature = 'memory-write-mode'
    expect(refusal(d)).toContain('memory.digest.feature: "memory-write-mode" is a mode, not a switch')
    const on = await load('memory', 'memory-demo.app.json')
    on.features.find((f: { id: string }) => f.id === 'memory-reviewer').default = true
    expect(refusal(on)).toContain('memory.reviewer.feature: "memory-reviewer" is on by default')
    const both = await load('memory', 'memory-demo.app.json')
    both.memory.write_mode = 'auto'
    expect(refusal(both)).toContain('memory.write_mode: is given with write_mode_feature too')
    const store = await load('memory', 'memory-demo.app.json')
    store.memory.store = 'nope'
    expect(refusal(store)).toContain('memory.store: "nope" is not in records')
    const volatile = await load('memory', 'memory-demo.app.json')
    volatile.records.facts.persist = false
    expect(refusal(volatile)).toContain('memory must survive a restart')
    const choices = await load('memory', 'memory-demo.app.json')
    choices.features[0].choices = ['auto', 'staged', 'wild']
    expect(refusal(choices)).toContain('are not write modes')
  })
})

describe('plans and goals', () => {
  it('writes the plan and the goal files', async () => {
    const files = await generated('plans', 'plans-demo.app.json')
    expect(text(files, 'src/plans.ts')).toContain('maxTasks: 6')
    expect(text(files, 'src/plans.ts')).toContain("featureKind: 'mode'")
    expect(text(files, 'src/plans.ts')).toContain("offChoice: 'legacy'")
    expect(text(files, 'src/goals.ts')).toContain("feature: 'goal-graph'")
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests', async () => {
    await runProject(await generated('plans', 'plans-demo.app.json'), ['plans.test.ts  (4 tests)', 'goals.test.ts  (3 tests)'])
  })

  it('refuses what plans and goals cannot do', async () => {
    const same = await load('plans', 'plans-demo.app.json')
    same.goals.store = 'planRecords'
    expect(refusal(same)).toContain('plans.store: is also the store of goals')
    const feature = await load('plans', 'plans-demo.app.json')
    feature.plans.feature = 'ghost'
    expect(refusal(feature)).toContain('plans.feature: "ghost" is not a feature of the design')
    const mode = await load('plans', 'plans-demo.app.json')
    mode.goals.feature = 'plan-mode'
    expect(refusal(mode)).toContain('goals.feature: "plan-mode" is a mode, not a switch')
    const volatile = await load('plans', 'plans-demo.app.json')
    volatile.records.goalRecords.persist = false
    expect(refusal(volatile)).toContain('goals must survive a restart')
  })
})

describe('turn', () => {
  it('writes the stage order as data, with respond added last', async () => {
    const files = await generated('turn', 'turn-demo.app.json')
    const turn = text(files, 'src/turn.ts')
    expect(turn).toContain('export const CHAT_TURN: TurnDesign')
    expect(turn).toContain("{ id: 'plan_gate', pauses: ['needs_plan_approval'] },")
    expect(turn).toContain("{ id: 'respond' },")
    expect(turn).toContain('export function runChatTurn(')
  })

  it.skipIf(problem)('writes a project of all the sections together that typechecks, builds and passes its own tests', async () => {
    await runProject(await generated('turn', 'turn-demo.app.json'), ['turn.test.ts  (6 tests)', 'loops.test.ts', 'memory.test.ts', 'plans.test.ts', 'goals.test.ts'])
  })

  it('refuses what a turn cannot do', async () => {
    const d = async (): Promise<Design> => load('turn', 'turn-demo.app.json')
    const unknown = await d()
    unknown.turn.chat.stages[4].use = 'loop:ghost'
    expect(refusal(unknown)).toContain('turn.chat.stages[4].use: "ghost" is not one of the design\'s loops')
    const word = await d()
    word.turn.chat.stages[0].use = 'think'
    expect(refusal(word)).toContain('turn.chat.stages[0].use: "think" is not a stage')
    const bare = await d()
    delete bare.turn.chat.classifier
    expect(refusal(bare)).toContain('turn.chat.stages[0].use: "classify" needs the turn\'s `classifier`')
    const order = await d()
    order.turn.chat.stages.unshift(order.turn.chat.stages.pop())
    expect(refusal(order)).toContain('the audit comes before the stage that makes the reply')
    const pauses = await d()
    pauses.turn.chat.stages[0].pauses = ['needs_approval']
    expect(refusal(pauses)).toContain('turn.chat.stages[0].pauses[0]: "classify" never ends the turn')
    const reply = await d()
    reply.turn.chat.stages = [{ id: 'classify', use: 'classify' }]
    expect(refusal(reply)).toContain('has no stage that produces a reply')
    const respond = await d()
    respond.turn.chat.stages[0].id = 'respond'
    expect(refusal(respond)).toContain('"respond" is the stage every turn ends with')
    const memory = await d()
    delete memory.memory
    expect(refusal(memory)).toContain('turn.chat.stages[1].use: "memory" needs the design\'s `memory` section')
  })
})

describe('commands', () => {
  it('writes the table with which surface has each command', async () => {
    const files = await generated('commands', 'commands-demo.app.json')
    const commands = text(files, 'src/commands.ts')
    expect(commands).toContain("export const SURFACES = [\"cli\",\"window\"] as const")
    expect(commands).toContain("surfaces: 'cli-only' as CommandRow<Surface>['surfaces']")
    expect(commands).toContain("reason: 'The window is closed with its close button.'")
    expect(commands).toContain("patchFor: (providerId, key) => ({ 'backend': providerId, 'apiKey': key })")
    expect(commands).toContain("export const CONSENT_VERSION = '2026-12-01'")
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests', async () => {
    await runProject(await generated('commands', 'commands-demo.app.json'), ['commands.test.ts  (6 tests)'])
  })

  it('refuses what a command table cannot do', async () => {
    const d = async (): Promise<Design> => load('commands', 'commands-demo.app.json')
    const noReason = await d()
    delete noReason.commands.table[4].reason
    expect(refusal(noReason)).toContain('commands.table[4].reason: /quit is only on cli: say why')
    const surface = await d()
    surface.commands.table[5].surfaces = 'phone-only'
    expect(refusal(surface)).toContain('commands.table[5].surfaces: "phone-only" is not "both"')
    const alias = await d()
    alias.commands.table[1].aliases = ['/help']
    expect(refusal(alias)).toContain("is another command's key")
    const twice = await d()
    twice.commands.table.push({ ...twice.commands.table[0] })
    expect(refusal(twice)).toContain('"/help" is in the table already')
    const first = await d()
    delete first.commands.providers
    expect(refusal(first)).toContain('commands.first_run: a first run offers providers')
    const secret = await d()
    delete secret.settings.apiKey.secret
    expect(refusal(secret)).toContain('commands.first_run.key_setting: "apiKey" holds a key')
    const unknown = await d()
    unknown.commands.first_run.backend_setting = 'ghost'
    expect(refusal(unknown)).toContain('commands.first_run.backend_setting: "ghost" is not one of the design\'s settings')
    const reason = await d()
    reason.commands.table[0].reason = 'because'
    expect(refusal(reason)).toContain('a command on both surfaces needs no reason')
  })
})

describe('exports and the designs without these sections', () => {
  const fixtures: [string, string, string][] = [['loops', 'loops-demo.app.json', 'loops'], ['memory', 'memory-demo.app.json', 'memory'], ['plans', 'plans-demo.app.json', 'plans'], ['plans', 'plans-demo.app.json', 'goals'], ['turn', 'turn-demo.app.json', 'turn'], ['commands', 'commands-demo.app.json', 'commands']]
  it.each(fixtures)('an export refuses a design with %s/%s (section %s), saying the part is not supported', async (name, file, section) => {
    const raw = await load(name, file)
    const result = validateDesign(raw, loadCatalogue(), { exportTo: ['langgraph'] } as never)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      const issue = result.issues.find((i) => i.path === section)
      expect(issue?.message).toMatch(/not supported in any framework yet \(support: missing\)/)
      expect(issue?.message).toContain(`Remove \`${section}\` to export`)
    }
  })

  it('every part these sections use is described, and none of them is supported in any framework yet', () => {
    for (const id of ['tool_loop', 'tool_control_plane', 'fact_memory', 'plans', 'plan_approval', 'goal_tree', 'turn_sequencer', 'intent_classifier', 'reply_audit', 'command_table', 'first_run', 'provider_setup', 'consent_gate']) {
      const part = loadCatalogue().parts.find((p) => p.id === `parts.${id}`)
      expect(part, id).toBeDefined()
      expect(Object.values(part!.support ?? {}).every((s) => s === 'missing'), id).toBe(true)
    }
  })

  it('a design without them has no trace of them: no section file, and the same files as before', () => {
    const files = generateProject(documentDesign(), { cases: documentCases() })
    for (const f of files) {
      for (const name of ['loops', 'memory', 'plans', 'goals', 'turn', 'commands']) expect(f.path).not.toBe(`src/${name}.ts`)
      expect(f.path).not.toMatch(/^test\/(loops|memory|plans|goals|turn|commands)\.test\.ts$/)
    }
    expect(generateProject(documentDesign(), { cases: documentCases() })).toEqual(files)
  })
})
