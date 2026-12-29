// @vitest-environment node
// G8-E PROOF FOR CHAT, SECOND PART (closes Chat proof gaps 2, 7, 8, 10, 11 of the work queue). It generates a project from
// fixtures/chat-proof/chat-proof-2.app.json (the design of the first proof plus: every reasoning layer of Aielia as a feature, commands with
// handlers, ...) with the hand-written glue in fixtures/chat-proof/overlay2, and compares what it does with Aielia's real pieces: the
// layer settings (applyLayerSettings, effectiveState, layerWarnings), the memory service's stores, the pending-action files.
// chat-proof.test.ts is not touched; the first design, its glue and its differences stay as they were.
//
//   | gap | what                                                                  | proved against                                          |
//   | 10  | features: `requires` (keeps value, warns), `follows`, `env_exact`     | applyLayerSettings env, effectiveState, layerWarnings   |
//   | 11  | commands with handlers                                                | matchCommand over Aielia's COMMAND_REGISTRY             |
//   | 2   | harness: layers wired from switches, checkpoint                      | the options Aielia's HarnessRuntime is run with, per feature state |
//   | 7   | decisions write / shell / email: pending file, diff preview, undo entry | Aielia's stagePendingAction / applyPendingAction / formatWriteDiff |
//   | 8   | memory: category, origin, sourceTurn, in-turn supersession, project   | Aielia's MemoryService.recordFacts and its stores       |
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore, createMemorySettingsStore, dispatchKeysFor, matchCommand, type ChatMessage, type ChatOptions, type ILLMClient, type LLMStructuredResponse, type SettingsStore, type ToolDefinition } from '@buildaharness/runtime'
import { fakeFs } from '@buildaharness/runtime/testkit'
import { GeneratorError, generateFromFile, generateProject, writeProject } from '../../app-generator/src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest as runVitest } from './support.js'

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 })

const FIXTURE = join(REPO, 'packages/proofs/fixtures/chat-proof')
const DESIGN = join(FIXTURE, 'chat-proof-2.app.json')
const problem = libraryProblem()

const src = (file: string): string => join(REPO, 'packages/aielia/src', file)
const aielia = async (file: string): Promise<any> => import(/* @vite-ignore */ src(file))
const load = async (): Promise<any> => JSON.parse(await readFile(DESIGN, 'utf8'))

interface GeneratedFeatures {
  FEATURES: readonly { id: string }[]
  createAppFeatures(store: SettingsStore, env: Record<string, string>): { on(id: string): Promise<boolean>; warnings(): Promise<string[]>; set(id: string, v: boolean | string): Promise<{ ok: boolean; reason?: string }>; settings(): Promise<{ id: string; value: unknown; default: unknown; changeable: boolean; why?: string }[]> }
}
interface GeneratedCommands {
  runCommand(line: string, surface: 'cli' | 'gui', handlers: Record<string, (args: string) => Promise<string[]>>): Promise<{ status: string; command?: string; handler?: string; lines?: string[] }>
  COMMAND_HANDLER_NAMES: Record<string, string>
}

let projectDir = ''
let built: { code: number; out: string } = { code: 1, out: 'not built' }
const mod = async <T>(name: string): Promise<T> => (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, `dist/${name}.js`)).href)) as T

beforeAll(async () => {
  if (problem) return
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-proof2-')), 'project')
  const { files } = await generateFromFile(DESIGN)
  await writeProject(files, dir)
  await mkdir(join(dir, 'src'), { recursive: true })
  await writeFile(join(dir, 'src/chat.ts'), await readFile(join(FIXTURE, 'overlay2/src/chat.ts.txt'), 'utf8'))
  await linkWorkspaceLibraries(dir)
  projectDir = dir
  built = await tsc(dir, ['-p', 'tsconfig.build.json'])
})
afterAll(async () => {
  if (projectDir) await rm(dirname(projectDir), { recursive: true, force: true })
})

describe.skipIf(problem)('the generated Chat project of the second proof', () => {
  it('typechecks, builds and passes its own tests as generated', async () => {
    expect(await tsc(projectDir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(built).toEqual({ code: 0, out: '' })
    const ran = await runVitest(projectDir)
    expect(ran.code, ran.out).toBe(0)
  })
})

// -- gap 10: features ---------------------------------------------------------------------------------------------------------------

describe.skipIf(problem)('gap 10: every reasoning layer of Aielia is a feature of the design and resolves as Aielia resolves it', () => {
  const states = async (choices: Record<string, boolean> | undefined, env: Record<string, string>) => {
    const { LAYER_SETTINGS } = await aielia('layer-switch-table.js')
    const layers = await aielia('layer-settings.js')
    const f = await mod<GeneratedFeatures>('features')
    const store = createMemorySettingsStore()
    if (choices) await store.setSetting('features', choices)
    const features = f.createAppFeatures(store, env)
    // what Aielia does with the same inputs: the choices are written into an environment, the operator's variables stay and are reported as pinned
    const live: Record<string, string | undefined> = { ...env }
    const pinned: Set<string> = layers.applyLayerSettings(choices, live).pinned
    const aieliaOn: Record<string, boolean> = {}
    const designOn: Record<string, boolean> = {}
    const flagOf: Record<string, boolean> = {}
    for (const layer of LAYER_SETTINGS) {
      aieliaOn[layer.id] = layers.effectiveState(layer, choices, pinned, { ...live })
      designOn[layer.id] = await features.on(layer.id)
      // the environment Aielia hands to the layers: a set flag says on or off, an absent one leaves the layer's own default
      if (layer.flag && !layer.followsLayer) flagOf[layer.id] = live[layer.flag] === undefined ? layer.defaultOn : live[layer.flag] === '1'
    }
    return { aieliaOn, designOn, flagOf, warnings: { aielia: layers.layerWarnings(choices, pinned, { ...live }) as string[], design: await features.warnings() }, features }
  }

  it('the design lists every layer, with Aielia\'s description, default, flag, caution and requirement', async () => {
    const d = await load()
    const { LAYER_SETTINGS } = await aielia('layer-switch-table.js')
    const f = await mod<GeneratedFeatures>('features')
    expect(d.features.length).toBe(LAYER_SETTINGS.length + 4) // the layers and planMode, memoryWriteMode, goal_graph, reply_audit
    expect(f.FEATURES.map((x) => x.id)).toEqual(expect.arrayContaining(LAYER_SETTINGS.map((l: any) => l.id)))
    for (const layer of LAYER_SETTINGS) {
      const x = d.features.find((y: any) => y.id === layer.id)
      expect(x, layer.id).toBeDefined()
      expect(x.description).toBe(layer.summary)
      if (layer.followsLayer) {
        expect(x).toMatchObject({ follows: layer.followsLayer })
        expect([x.default, x.env, x.requires]).toEqual([undefined, undefined, undefined])
        continue
      }
      expect([x.default, x.caution, x.requires]).toEqual([layer.defaultOn, layer.caution, layer.requires ? [...layer.requires] : undefined])
      if (layer.flag) expect(x.env).toBe(layer.flag)
      else expect(x).toMatchObject({ locked: true, who: 'operator' })
      expect(x.requires_policy).toBe(layer.requires ? 'warn' : undefined)
      // a flag outside the design's prefix (HARNESS_TRAJECTORY_SUPERVISOR) is declared as an existing variable
      expect(x.env_exact === true).toBe(layer.flag !== undefined && !layer.flag.startsWith('AUDIT_'))
    }
    expect(d.features.find((y: any) => y.id === 'supervisor')).toMatchObject({ env: 'HARNESS_TRAJECTORY_SUPERVISOR', env_exact: true })
  })

  it('defaults: every layer is on or off as in Aielia, and the flags Aielia hands over agree', async () => {
    const s = await states(undefined, {})
    expect(s.designOn).toEqual(s.aieliaOn)
    for (const [id, v] of Object.entries(s.flagOf)) expect([id, s.designOn[id]]).toEqual([id, v])
    expect(s.designOn.supervisor).toBe(true)
    expect(s.designOn.diagnostics).toBe(true)
    expect(s.warnings.design).toEqual(s.warnings.aielia)
    expect(s.warnings.design).toEqual([])
  })

  it('a user\'s choices (on and off) reach the flags and the design alike', async () => {
    const s = await states({ semantic_hypotheses: true, constraint_check: false, memory_audit_log: true, supervisor: false }, {})
    expect(s.designOn).toEqual(s.aieliaOn)
    for (const [id, v] of Object.entries(s.flagOf)) expect([id, s.designOn[id]]).toEqual([id, v])
    expect([s.designOn.semantic_hypotheses, s.designOn.constraint_check, s.designOn.supervisor]).toEqual([true, false, false])
  })

  it('an operator\'s variable wins over a choice, also for a variable outside the prefix (HARNESS_TRAJECTORY_SUPERVISOR)', async () => {
    const s = await states({ constraint_check: false, supervisor: true }, { AUDIT_SEMANTIC_CONSTRAINT_CHECK: '1', HARNESS_TRAJECTORY_SUPERVISOR: '0' })
    expect(s.designOn).toEqual(s.aieliaOn)
    expect([s.designOn.constraint_check, s.designOn.supervisor]).toEqual([true, false])
    const rows = await s.features.settings()
    expect(rows.find((r) => r.id === 'supervisor')).toMatchObject({ changeable: false })
    expect(rows.find((r) => r.id === 'supervisor')!.why).toContain('HARNESS_TRAJECTORY_SUPERVISOR')
  })

  it('`requires`: a layer whose requirement is off KEEPS its value and is reported, exactly as Aielia reports it', async () => {
    const s = await states({ reviewer_revision: true, reviewer_adversarial: false, mandatory_verification: false }, {})
    expect(s.designOn).toEqual(s.aieliaOn)
    expect(s.designOn.reviewer_revision).toBe(true)
    expect(s.designOn.semantic_grounding).toBe(true) // on by default, needs verification, which is off
    expect(s.warnings.design.sort()).toEqual(s.warnings.aielia.sort())
    expect(s.warnings.design).toHaveLength(2)
    // and it can still be changed: the requirement does not block it
    const rows = await s.features.settings()
    expect(rows.find((r) => r.id === 'reviewer_revision')).toMatchObject({ changeable: true })
    // a layer that is off needs nothing: no report
    const quiet = await states({ reviewer_adversarial: false }, {})
    expect(quiet.warnings.design).toEqual(quiet.warnings.aielia)
    expect(quiet.warnings.design).toEqual([])
  })

  it('`follows`: a layer with no switch of its own is on exactly when its leader is, and cannot be set', async () => {
    const s = await states({ control_state: false }, {})
    expect(s.designOn).toEqual(s.aieliaOn)
    expect([s.designOn.control_state, s.designOn.diagnostics, s.designOn.hypothesis]).toEqual([false, false, false])
    const set = await s.features.set('diagnostics', true)
    expect(set).toMatchObject({ ok: false })
    expect(set.reason).toContain('follows "control_state"')
    const pinned = await states(undefined, { AUDIT_CONTROL_STATE_GATE: '0' })
    expect(pinned.designOn).toEqual(pinned.aieliaOn)
    expect(pinned.designOn.diagnostics).toBe(false)
  })

  it('the locked layer cannot be turned off, on either side', async () => {
    const s = await states({ approval_staging: false }, {})
    expect(s.designOn).toEqual(s.aieliaOn)
    expect(s.designOn.approval_staging).toBe(true)
    expect(await s.features.set('approval_staging', false)).toMatchObject({ ok: false })
  })

  // Documented difference (D-F1): a pin Aielia reads as on for any word but an off word ("banana"); the part reads only on/off words and holds the rest off.
  it('D-F1: a pin that is neither an on nor an off word', async () => {
    const s = await states(undefined, { AUDIT_SEMANTIC_HYPOTHESES: 'banana' })
    expect(s.aieliaOn.semantic_hypotheses).toBe(true)
    expect(s.designOn.semantic_hypotheses).toBe(false)
  })

  it('the design refuses an env outside the prefix unless it says it is an existing variable, and `follows` with its own switch fields', async () => {
    const refusal = (d: unknown): string => {
      try {
        generateProject(d as never, { cases: [] })
      } catch (e) {
        return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
      }
      return ''
    }
    expect(refusal(await load())).toBe('')
    const bare = await load()
    delete bare.features.find((f: any) => f.id === 'supervisor').env_exact
    expect(refusal(bare)).toContain('must start with AUDIT_')
    const own = await load()
    own.features.find((f: any) => f.id === 'diagnostics').default = true
    expect(refusal(own)).toContain('a feature that follows another has no default of its own')
    const loop = await load()
    loop.features.find((f: any) => f.id === 'control_state').follows = 'diagnostics'
    expect(refusal(loop)).toContain('follows another feature itself')
    const none = await load()
    none.features.find((f: any) => f.id === 'diagnostics').follows = 'nope'
    expect(refusal(none)).toContain('"nope" is not a feature of the design')
    const useless = await load()
    useless.features.find((f: any) => f.id === 'supervisor').requires_policy = 'warn'
    expect(refusal(useless)).toContain('requires nothing')
  })
})

// -- gap 11: commands with handlers ---------------------------------------------------------------------------------------------------

describe.skipIf(problem)('gap 11: a command row names a handler the app supplies, and the generated runCommand calls it', () => {
  it('the lines that Aielia\'s registry resolves to a command reach the handler of that row, with the same words', async () => {
    const d = await load()
    const { COMMAND_REGISTRY } = await aielia('commands.js')
    const c = await mod<GeneratedCommands>('commands')
    const calls: [string, string][] = []
    const handlers = Object.fromEntries(Object.values(c.COMMAND_HANDLER_NAMES).map((name) => [name, async (args: string) => (calls.push([name, args]), [`ran ${name}`])]))
    expect(Object.keys(c.COMMAND_HANDLER_NAMES)).toEqual(d.commands.table.filter((r: any) => r.handler).map((r: any) => r.name))
    const names: string[] = d.commands.table.map((r: any) => r.name)
    const live = COMMAND_REGISTRY.filter((r: any) => names.includes(r.name))
    const lines = ['/memory', '/memory confirm 2', '/memory forget 3', '/why', '/plan graph', '/help', 'hello there', '/undo-action 4']
    let ran = 0
    for (const line of lines) {
      const theirs = matchCommand(live, line, 'cli')
      const mine = await c.runCommand(line, 'cli', handlers)
      if (!theirs) {
        expect(mine.status, line).toBe('none')
        continue
      }
      const handler = c.COMMAND_HANDLER_NAMES[theirs.row.name]
      if (!handler) {
        expect(mine, line).toEqual({ status: 'unhandled', command: theirs.row.name })
        continue
      }
      ran++
      expect(mine, line).toEqual({ status: 'ran', command: theirs.row.name, handler, lines: [`ran ${handler}`] })
      expect(calls.at(-1), line).toEqual([handler, theirs.args])
    }
    expect(ran).toBe(5)
    // longest name first: '/memory confirm 2' is the confirm command, not '/memory' with the words "confirm 2"
    expect(calls).toContainEqual(['memoryConfirm', '2'])
    expect(calls).toContainEqual(['memory', ''])
    // the design refuses two commands with one handler
    const twice = await load()
    twice.commands.table.find((r: any) => r.name === '/why').handler = 'memory'
    try {
      generateProject(twice as never, { cases: [] })
      throw new Error('accepted')
    } catch (e) {
      expect(e instanceof GeneratorError ? e.issues.map((i) => i.message).join() : String(e)).toContain('one handler runs one command')
    }
  })
})

// -- gap 8: memory detail ----------------------------------------------------------------------------------------------------------

/** What both sides are told a message states. */
interface Stated {
  text: string
  durable: boolean
  confidence: 'high' | 'medium' | 'low'
  category: string
  key?: string
}
interface GeneratedMemory {
  createMemory(ports: { store: SettingsStore; features?: unknown; project?: () => string }): {
    submit(candidate: Record<string, unknown>, writer?: string, turn?: string): Promise<{ route: string }>
    facts(): Promise<Record<string, any>[]>
    pending(): Promise<Record<string, any>[]>
    render(): Promise<{ block: string }>
  }
}

const NO_CONTRADICTIONS = JSON.stringify({ contradictions: [], corroborations: [] })
const quietModel = {
  async *callChat() {
    yield ''
  },
  async callChatSync() {
    return ''
  },
  async callChatStructured(): Promise<LLMStructuredResponse> {
    return { content: NO_CONTRADICTIONS }
  },
}
/** The fields of a stored fact that the two sides share the meaning of; the clock's own fields are left out. */
const shape = (f: Record<string, any>): Record<string, unknown> => Object.fromEntries(['text', 'source', 'durable', 'confidence', 'category', 'origin', 'sourceTurn', 'project', 'key', 'supersedes'].filter((k) => f[k] !== undefined).map((k) => [k, f[k]]))

describe.skipIf(problem)('gap 8: a stored fact carries category, origin and sourceTurn; a keyed fact is superseded in the turn; a project fact belongs to its project', () => {
  /** The same five statements on both sides: what the classifier says in a turn, as the turn hands it to memory. */
  async function both() {
    const { MemoryService, DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, RETIRED_FACTS_KEY } = await aielia('memory-service.js')
    const { InMemoryExperienceStore } = await import('@buildaharness/harness')
    const adapter = new InMemoryAdapter()
    let theirProject = 'alpha'
    const service = new MemoryService(adapter, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), quietModel as never, () => undefined, () => theirProject)
    const m = await mod<GeneratedMemory>('memory')
    let myProject = 'alpha'
    const mine = m.createMemory({ store: createMemorySettingsStore(), project: () => myProject })
    const steps: { turn: string; facts: Stated[] }[] = [
      { turn: 's1', facts: [{ text: 'the user lives in Austin', durable: true, confidence: 'high', category: 'location', key: 'home_city' }] },
      { turn: 's1', facts: [{ text: 'the user lives in Austin', durable: true, confidence: 'high', category: 'location', key: 'home_city' }] }, // restated
      { turn: 's2', facts: [{ text: 'the user lives in Berlin', durable: true, confidence: 'high', category: 'location', key: 'home_city' }] }, // replaces
      { turn: 's2', facts: [{ text: 'the user may live in Paris', durable: true, confidence: 'medium', category: 'location', key: 'home_city' }] }, // waits, retires nothing
      { turn: 's3', facts: [{ text: 'the user is building the alpha stack', durable: true, confidence: 'high', category: 'project' }, { text: 'the user is named Priya', durable: true, confidence: 'high', category: 'identity' }] },
    ]
    const routes: string[] = []
    for (const step of steps) {
      // a message that no lexical rule of Aielia's reads: the proof is about what the classifier states
      await service.recordFacts(step.turn, 'ok, noted', step.facts as never)
      for (const f of step.facts) routes.push((await mine.submit({ text: f.text, source: 'model_inferred', durable: f.durable, confidence: f.confidence, category: f.category, ...(f.key ? { key: f.key } : {}) }, 'in_turn', `turn:${step.turn}`)).route)
    }
    const theirs = async () => ({
      durable: ((await adapter.get(DURABLE_FACTS_KEY)) as any[]) ?? [],
      pending: ((await adapter.get(PENDING_CONFIRMATION_KEY)) as any[]) ?? [],
      retired: ((await adapter.get(RETIRED_FACTS_KEY)) as any[]) ?? [],
    })
    return { service, theirs, mine, routes, setProject: (p: string) => ((theirProject = p), (myProject = p)) }
  }

  it('the live facts, the waiting fact and the block shown to the model are the same on both sides', async () => {
    const x = await both()
    const t = await x.theirs()
    const liveMine = await x.mine.facts()
    expect(liveMine.map(shape)).toEqual(t.durable.filter((f) => !f.retiredAt).map(shape))
    expect(liveMine.map((f) => f.text)).toEqual(['the user lives in Berlin', 'the user is building the alpha stack', 'the user is named Priya'])
    // the three fields, and the replaced value named
    expect(liveMine[0]).toMatchObject({ category: 'location', origin: 'user', sourceTurn: 'turn:s2', key: 'home_city', supersedes: 'the user lives in Austin' })
    expect(liveMine[1]).toMatchObject({ category: 'project', project: 'alpha', sourceTurn: 'turn:s3' })
    expect(liveMine[2]!.project).toBeUndefined() // only the project category is scoped
    // what waits: same text and fields; the old value stays live until a person answers
    expect((await x.mine.pending()).map(shape)).toEqual(t.pending.map(shape))
    expect(t.pending.map((f) => f.text)).toEqual(['the user may live in Paris'])
    expect(t.pending[0].category).toBe('location')
    // the restated value was kept once, on both sides
    expect(x.routes).toEqual(['durable', 'duplicate', 'durable', 'pending', 'durable', 'durable'])
    expect(t.durable.filter((f) => f.text === 'the user lives in Austin')).toHaveLength(0) // Aielia moved the replaced value to its retired list
    expect(t.retired.map((f) => f.text)).toEqual(['the user lives in Austin'])
    expect((await x.mine.facts()).some((f) => f.text === 'the user lives in Austin')).toBe(false) // the generated list keeps it only as retired (D-M1)
    // the block for the model, in this project and in another
    const block = async (project: string): Promise<[string, string]> => {
      x.setProject(project)
      return [(await x.service.loadFacts('s2')).factsBlock, (await x.mine.render()).block]
    }
    const inAlpha = await block('alpha')
    expect(inAlpha[1]).toBe(inAlpha[0])
    expect(inAlpha[0]).toContain('alpha stack')
    const inBeta = await block('beta')
    expect(inBeta[1]).toBe(inBeta[0])
    expect(inBeta[0]).toContain('Priya')
    expect(inBeta[0]).not.toContain('alpha stack')
  })

  it('a stated fact that goes through the generated turn carries the same fields as the one Aielia keeps', async () => {
    const stated: Stated[] = [{ text: 'lives in Lisbon', durable: true, confidence: 'high', category: 'location' }, { text: 'the user is named Priya', durable: true, confidence: 'medium', category: 'identity' }]
    const script: Script = { loop: ['Nice to meet you.'], classify: (m) => (m.includes('Priya') ? { facts: stated } : {}) }
    const turns = [{ message: 'Hi, my name is Priya and I live in Lisbon, planning a longer project.', options: { sessionId: 's1' } }]
    const [a, g] = [await runSide('aielia', script, turns), await runSide('generated', script, turns)]
    const keys = (o: unknown): string[] => Object.keys(o as object).sort()
    expect(keys(g.durable[0])).toEqual(keys(a.durable[0]))
    expect(keys(g.pending[0])).toEqual(keys(a.pending[0]))
    expect(g.durable.map(shape)).toEqual(a.durable.map(shape))
    expect(g.pending.map(shape)).toEqual(a.pending.map(shape))
    expect(g.durable[0]).toMatchObject({ category: 'location', origin: 'user', sourceTurn: 'turn:s1' })
    expect(g.pending[0]).toMatchObject({ category: 'identity', origin: 'user', sourceTurn: 'turn:s1' })
  })
})

// -- gap 7: held actions ---------------------------------------------------------------------------------------------------------------

interface GeneratedApprovals {
  createChatApprovals(ports: { fs: unknown; workspace: string; hooks: Record<string, unknown> }): {
    stage(call: { id: string; name: string; input: Record<string, unknown> }, decision: string): Promise<{ pendingActionId: string; reason: string }>
    answer(id: string, approved: boolean): Promise<{ status: string; text?: string; operation?: string; error?: string }>
    undoLog: { list(): Promise<Record<string, any>[]> }
  }
  HELD_ACTIONS: Record<string, string>
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
/** A generated pending file without what format v2 adds to Chat's keys. The generated app keeps the preview a person was shown and its
 * fingerprint, so a yes is refused when that changed; Aielia's version 1 record has nowhere to keep them. */
const chatKeys = (text: string): string => {
  const { formatVersion, basis, shown, fingerprint, ...rest } = JSON.parse(text) as Record<string, unknown>
  expect(formatVersion).toBe(2)
  expect(fingerprint).toMatch(/^[0-9a-f]{64}$/)
  expect(shown).toBeDefined()
  expect(basis).not.toBeUndefined()
  return JSON.stringify(rest)
}
/** The text of a file with its random ids numbered in order of appearance. */
const numbered = (text: string, ids: string[]): string => ids.reduce((t, id, i) => t.split(id).join(`<id${i + 1}>`), text)

describe.skipIf(problem)('gap 7: the held write, shell command and email are generated from decisions and leave what Aielia leaves', () => {
  let savedFormatPin: string | undefined
  beforeEach(() => {
    // R4: Aielia writes format v2 by default; its v1 keys are what is compared, so this proof pins Aielia to v1 (the operator pin 0).
    savedFormatPin = process.env.ASSISTANT_SHARED_APPROVAL_FORMAT
    process.env.ASSISTANT_SHARED_APPROVAL_FORMAT = '0'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
  })
  afterEach(() => {
    if (savedFormatPin === undefined) delete process.env.ASSISTANT_SHARED_APPROVAL_FORMAT
    else process.env.ASSISTANT_SHARED_APPROVAL_FORMAT = savedFormatPin
    vi.useRealTimers()
  })

  const files = (fs: { files: Map<string, string> }, prefix: string): Record<string, string> => Object.fromEntries([...fs.files].filter(([p]) => p.startsWith(prefix)))
  const only = <T>(o: Record<string, T>): [string, T] => Object.entries(o)[0]!

  it('the preview of a write is Aielia\'s: the same diff for a new file, an edit, an added or removed line, two far-apart edits and a lost final newline', async () => {
    const { formatWriteDiff } = await aielia('diff-format.js')
    const { executeFileTool } = await aielia('file-tools.js')
    const g = await mod<GeneratedApprovals>('chat-approvals')
    const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n')
    const cases: [string | undefined, string][] = [
      [undefined, 'a brand new file\nwith two lines'],
      ['one\ntwo\nthree\n', 'one\nTWO\nthree\n'],
      ['one\ntwo\nthree\n', 'one\ntwo\nthree\nfour\n'],
      ['one\ntwo\nthree\nfour\n', 'one\nthree\nfour\n'],
      [long, long.replace('line 3\n', 'line three\n').replace('line 28', 'line twenty-eight')],
      ['no newline at the end', 'no newline at the end\n'],
      ['same\n', 'same\n'],
      [Array.from({ length: 40 }, (_, i) => `old ${i}`).join('\n'), Array.from({ length: 40 }, (_, i) => `new ${i}`).join('\n')],
    ]
    for (const [before, after] of cases) {
      const fs = fakeFs()
      if (before !== undefined) await fs.writeTextFile('/ws/f.txt', before)
      const chat = g.createChatApprovals({ fs, workspace: '/ws', hooks: {} })
      const held = await chat.stage({ id: 't', name: 'write_file', input: { path: 'f.txt', content: after } }, 'writeFile')
      // Aielia's own staging keeps the final newline of the file it replaces; the reason it shows is built from the same diff
      const theirs = fakeFs()
      if (before !== undefined) await theirs.writeTextFile('/ws/f.txt', before)
      const staged = await executeFileTool({ backend: theirs, workspaceRoot: '/ws' }, 'write_file', { path: 'f.txt', content: after })
      const wanted = `Proposes writing to "f.txt":\n${formatWriteDiff(before, staged.content)}`
      expect(held.reason, JSON.stringify(after).slice(0, 40)).toBe(wanted)
    }
  })

  it('a write: same pending file, same text for the model, same file, same undo entry; the held file is gone after the yes', async () => {
    const { executeFileTool, applyPendingAction } = await aielia('file-tools.js')
    const g = await mod<GeneratedApprovals>('chat-approvals')
    const start = 'one\ntwo\n'
    const input = { path: 'f.txt', content: 'one\nTWO' }
    const [a, b] = [fakeFs(), fakeFs()]
    for (const fs of [a, b]) await fs.writeTextFile('/ws/f.txt', start)
    const chat = g.createChatApprovals({ fs: b, workspace: '/ws', hooks: {} })
    const staged = await executeFileTool({ backend: a, workspaceRoot: '/ws' }, 'write_file', input)
    const held = await chat.stage({ id: 't', name: 'write_file', input }, 'writeFile')
    const [pa, pb] = [only(files(a, '/ws/.pending-actions/')), only(files(b, '/ws/.pending-actions/'))]
    expect(chatKeys(numbered(pb[1], [held.pendingActionId]))).toBe(numbered(pa[1], [staged.id])) // Aielia's bytes, then what binds the yes to the preview shown
    expect(JSON.parse(chatKeys(pb[1]))).toEqual({ id: held.pendingActionId, stagedAt: '2026-03-01T00:00:00.000Z', kind: 'write', path: 'f.txt', content: 'one\nTWO\n' })
    // yes
    const theirs = await applyPendingAction(a, '/ws', staged.id)
    const mine = await chat.answer(held.pendingActionId, true)
    expect(mine).toMatchObject({ status: 'applied', operation: 'write' })
    expect(a.files.get('/ws/f.txt')).toBe(b.files.get('/ws/f.txt'))
    expect(files(b, '/ws/.pending-actions/')).toEqual({})
    expect(files(a, '/ws/.pending-actions/')).toEqual({})
    // the text the model reads: Aielia's own result line (action-approval-service.ts: `Wrote "path" (n lines, n bytes).`)
    const lineCount = theirs.content.length === 0 ? 0 : theirs.content.split('\n').length
    const byteCount = new TextEncoder().encode(theirs.content).length
    expect(mine.text).toBe(`Wrote "${theirs.path}" (${lineCount} line${lineCount === 1 ? '' : 's'}, ${byteCount} byte${byteCount === 1 ? '' : 's'}).`)
    // the undo entry: one file in each, the same fields and values
    const [ua, ub] = [only(files(a, '/ws/.undo-log/')), only(files(b, '/ws/.undo-log/'))]
    const entry = (text: string, pending: string): Record<string, unknown> => JSON.parse(text.replace(UUID_RE, (id) => (id === pending ? '<pending>' : '<id>')))
    expect(entry(ub[1], held.pendingActionId)).toEqual(entry(ua[1], staged.id))
    expect(entry(ub[1], held.pendingActionId)).toEqual({ id: '<id>', appliedActionId: '<pending>', kind: 'write', path: 'f.txt', previousContent: start, appliedAt: '2026-03-01T00:00:00.000Z', undoable: true })
    // the key order too: the shared codec writes a write entry in Aielia's own order (id, appliedActionId, kind, path, appliedAt, undoable, previousContent)
    expect(Object.keys(JSON.parse(ub[1]))).toEqual(Object.keys(JSON.parse(ua[1])))
    expect(Object.keys(JSON.parse(ub[1]))).toEqual(['id', 'appliedActionId', 'kind', 'path', 'appliedAt', 'undoable', 'previousContent'])
  })

  it('a write to a new file has previousContent null in the undo entry, and a declined write leaves no file and no held action', async () => {
    const { executeFileTool, applyPendingAction } = await aielia('file-tools.js')
    const g = await mod<GeneratedApprovals>('chat-approvals')
    const [a, b] = [fakeFs(), fakeFs()]
    const chat = g.createChatApprovals({ fs: b, workspace: '/ws', hooks: {} })
    const staged = await executeFileTool({ backend: a, workspaceRoot: '/ws' }, 'write_file', { path: 'n.txt', content: 'fresh' })
    const held = await chat.stage({ id: 't', name: 'write_file', input: { path: 'n.txt', content: 'fresh' } }, 'writeFile')
    await applyPendingAction(a, '/ws', staged.id)
    await chat.answer(held.pendingActionId, true)
    expect(JSON.parse(only(files(b, '/ws/.undo-log/'))[1]).previousContent).toBeNull()
    expect(JSON.parse(only(files(a, '/ws/.undo-log/'))[1]).previousContent).toBeNull()
    const second = await chat.stage({ id: 't2', name: 'write_file', input: { path: 'no.txt', content: 'x' } }, 'writeFile')
    expect(await chat.answer(second.pendingActionId, false)).toEqual({ status: 'declined' })
    expect(b.files.get('/ws/no.txt')).toBeUndefined()
    expect(files(b, '/ws/.pending-actions/')).toEqual({})
    expect(await chat.answer(second.pendingActionId, true)).toEqual({ status: 'gone' })
    await expect(chat.stage({ id: 't3', name: 'write_file', input: { path: '../escape.txt', content: 'x' } }, 'writeFile')).rejects.toThrow()
    await expect(executeFileTool({ backend: a, workspaceRoot: '/ws' }, 'write_file', { path: '../escape.txt', content: 'x' })).rejects.toThrow()
  })

  it('a shell command: same pending file, the hook gets the same command and folder, and the same undo entry records what it added, changed and removed', async () => {
    const { stagePendingAction, applyPendingAction } = await aielia('file-tools.js')
    const g = await mod<GeneratedApprovals>('chat-approvals')
    const [a, b] = [fakeFs(), fakeFs()]
    for (const fs of [a, b]) {
      await fs.writeTextFile('/ws/keep.txt', 'kept')
      await fs.writeTextFile('/ws/edit.txt', 'before')
      await fs.writeTextFile('/ws/gone.txt', 'bye')
    }
    const ran: string[][] = []
    // the command: adds a file, edits one, removes one
    const run = (fs: typeof a, who: string) => async (command: string, cwd: string) => {
      ran.push([who, command, cwd])
      await fs.writeTextFile('/ws/new.txt', 'added')
      await fs.writeTextFile('/ws/edit.txt', 'after')
      await fs.removeFile('/ws/gone.txt')
      return { output: 'ok', exitCode: 0, timedOut: false }
    }
    const chat = g.createChatApprovals({ fs: b, workspace: '/ws', hooks: { runCommand: run(b, 'generated') } })
    const staged = await stagePendingAction(a, '/ws', { kind: 'shell', command: 'make', cwd: '.' })
    const held = await chat.stage({ id: 't', name: 'run_shell_command', input: { command: 'make', cwd: '.' } }, 'runShell')
    expect(chatKeys(numbered(only(files(b, '/ws/.pending-actions/'))[1], [held.pendingActionId]))).toBe(numbered(only(files(a, '/ws/.pending-actions/'))[1], [staged.id]))
    expect(held.reason).toBe('Proposes running: make\n  (cwd: .)')
    expect(ran).toEqual([])
    const theirs = await applyPendingAction(a, '/ws', staged.id, { executeShell: run(a, 'aielia') })
    const mine = await chat.answer(held.pendingActionId, true)
    expect(mine).toMatchObject({ status: 'applied', operation: 'shell' })
    expect(ran).toEqual([['aielia', 'make', '/ws'], ['generated', 'make', '/ws']])
    expect(theirs.execution.exitCode).toBe(0)
    expect([...b.files].filter(([p]) => !p.includes('/.')).sort()).toEqual([...a.files].filter(([p]) => !p.includes('/.')).sort())
    const entry = (text: string, pending: string): Record<string, unknown> => JSON.parse(text.replace(UUID_RE, (id) => (id === pending ? '<pending>' : '<id>')))
    const [ua, ub] = [only(files(a, '/ws/.undo-log/')), only(files(b, '/ws/.undo-log/'))]
    expect(entry(ub[1], held.pendingActionId)).toEqual(entry(ua[1], staged.id))
    expect(entry(ub[1], held.pendingActionId)).toMatchObject({ kind: 'shell', command: 'make', undoable: true, added: ['/ws/new.txt'], modified: [{ path: '/ws/edit.txt', previousContent: 'before' }], deleted: [{ path: '/ws/gone.txt', previousContent: 'bye' }] })
    expect(files(b, '/ws/.pending-actions/')).toEqual({})
  })

  it('an email: same pending file, the hook gets the same message only after the yes, and nothing is logged for undo', async () => {
    const { stagePendingAction, applyPendingAction } = await aielia('file-tools.js')
    const g = await mod<GeneratedApprovals>('chat-approvals')
    const [a, b] = [fakeFs(), fakeFs()]
    const sent: unknown[] = []
    const message = { to: 'priya@example.com', subject: 'Plans', body: 'See you at nine.', cc: 'sam@example.com' }
    const chat = g.createChatApprovals({ fs: b, workspace: '/ws', hooks: { sendEmail: async (m: unknown) => (sent.push(m), { ok: true }) } })
    const staged = await stagePendingAction(a, '/ws', { kind: 'email', ...message })
    const held = await chat.stage({ id: 't', name: 'send_email', input: message }, 'sendEmail')
    expect(chatKeys(numbered(only(files(b, '/ws/.pending-actions/'))[1], [held.pendingActionId]))).toBe(numbered(only(files(a, '/ws/.pending-actions/'))[1], [staged.id]))
    expect(sent).toEqual([])
    const theirs: unknown[] = []
    await applyPendingAction(a, '/ws', staged.id, { sendEmail: async (m: unknown) => (theirs.push(m), { ok: true } as never) })
    expect(await chat.answer(held.pendingActionId, true)).toMatchObject({ status: 'applied', operation: 'email' })
    expect(sent).toEqual(theirs)
    expect(sent).toEqual([message])
    expect(files(b, '/ws/.undo-log/')).toEqual({})
    expect(files(a, '/ws/.undo-log/')).toEqual({})
    expect(files(b, '/ws/.pending-actions/')).toEqual({})
  })

  it('the design says which tool is held by which decision, and a tool\'s body is a hook the app supplies', async () => {
    const d = await load()
    const g = await mod<GeneratedApprovals>('chat-approvals')
    expect(g.HELD_ACTIONS).toEqual({ writeFile: 'write', runShell: 'shell', sendEmail: 'email' })
    const tools = await mod<{ TOOL_STAGES: Record<string, string>; TOOL_HOOKS: Record<string, string>; toolBodies(h: Record<string, unknown>): Record<string, () => Promise<string>> }>('tools')
    expect(tools.TOOL_STAGES).toEqual({ write_file: 'writeFile', run_shell_command: 'runShell', send_email: 'sendEmail' })
    expect(tools.TOOL_HOOKS).toEqual({ read_file: 'readFile', list_directory: 'listDirectory', create_reminder: 'createReminder', list_reminders: 'listReminders' })
    const bodies = tools.toolBodies({ readFile: async () => 'text' })
    expect(await bodies.read_file!()).toBe('text')
    await expect(bodies.write_file!()).rejects.toThrow(/held for approval/)
    await expect(bodies.list_directory!()).rejects.toThrow(/no hook/)
    // the design refuses a held tool without a decision, a decision no tool names, and a tool class that does not fit
    const refusal = (x: unknown): string => {
      try {
        generateProject(x as never, { cases: [] })
      } catch (e) {
        return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
      }
      return ''
    }
    expect(refusal(d)).toBe('')
    const unnamed = await load()
    unnamed.tools.send_email.stage = { decision: 'writeFile' }
    delete unnamed.tools.send_email
    expect(refusal(unnamed)).toContain('no tool names this decision')
    const wrong = await load()
    wrong.tools.run_shell_command.harness_class = 'read'
    expect(refusal(wrong)).toContain('is a "execute" tool, not "read"'.replace('is a', 'so it is a'))
  })
})

// -- gap 2: the harness ------------------------------------------------------------------------------------------------------------

/** The options one harness run was started with, by the layer of the design that names each. */
type Wired = Record<string, boolean>

/** Which layers of the design's `harness` section are wired in the options of a run. */
function wiredLayers(layers: Record<string, { option: string; shape: string }>, options: Record<string, unknown>): Wired {
  return Object.fromEntries(Object.entries(layers).map(([name, l]) => [name, l.shape === 'hook' ? typeof options[l.option] === 'function' : options[l.option] === true]))
}

describe.skipIf(problem)('gap 2: the harness section wires the layers from their switches as Aielia\'s harness bridge wires them', () => {
  const states: { name: string; choices?: Record<string, boolean>; env?: Record<string, string> }[] = [
    { name: 'the defaults' },
    { name: 'the four semantic checks off', choices: { semantic_contradiction: false, failure_match: false, change_review: false, criterion_coverage: false } },
    { name: 'the supervisor, the constraint check, the reviewer, verification and the control state off', choices: { supervisor: false, constraint_check: false, reviewer_adversarial: false, mandatory_verification: false, control_state: false } },
    { name: 'the retries and learning turned the other way', choices: { retry_system_errors: false, retry_failed_task: true, experience_learning: true } },
    { name: 'an operator variable outside the prefix beats a choice', choices: { supervisor: true }, env: { HARNESS_TRAJECTORY_SUPERVISOR: '0' } },
  ]

  async function aieliaRun(choices: Record<string, boolean> | undefined, env: Record<string, string>): Promise<{ options: Record<string, unknown>; checkpointKeys: string[]; left: string[] }> {
    const { HarnessRuntime } = await import('@buildaharness/harness')
    const layers = await aielia('layer-settings.js')
    const { PersonalAssistant } = await aielia('assistant.js')
    const seen: Record<string, unknown>[] = []
    const original = HarnessRuntime.prototype.run
    const spy = vi.spyOn(HarnessRuntime.prototype, 'run').mockImplementation(function (this: unknown, ...args: any[]) {
      seen.push(args[2])
      return (original as any).apply(this, args)
    })
    const before = { ...process.env }
    Object.assign(process.env, env)
    layers.applyLayerSettings(choices, process.env)
    try {
      const memory = new RecordingMemory()
      const checkpoints = new RecordingMemory() // Aielia keeps the checkpoint in a store of its own (D-H1); the generated project keeps it with the attempts
      const fs = fakeFs()
      const a = new PersonalAssistant({ llmClient: scriptedClient({ loop: ['Tokyo is in JST.'] }, (await aielia('scripted-llm-client.js')).createScriptedLLMClient({})), memory, checkpointStore: checkpoints, fileTools: { backend: fs, workspaceRoot: '/ws' }, replyAudit: false })
      await a.turn('Tell me about time zones in Japan and why they matter.', { sessionId: 's1' })
      return { options: seen[0]!, checkpointKeys: [...checkpoints.written.keys()].filter((k) => k.startsWith('harness-checkpoint:')), left: [(await checkpoints.get('harness-checkpoint:turn:s1')) === undefined ? '' : 'checkpoint', (await memory.get('resume-attempts:s1')) === undefined ? '' : 'attempts'].filter(Boolean) }
    } finally {
      layers.applyLayerSettings(undefined, process.env)
      for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]
      for (const [k, v] of Object.entries(before)) if (process.env[k] !== v) process.env[k] = v
      spy.mockRestore()
    }
  }

  async function generatedRun(choices: Record<string, boolean> | undefined, env: Record<string, string>): Promise<{ options: Record<string, unknown>; checkpointKeys: string[]; left: string[] }> {
    const { HarnessRuntime } = (await import(/* @vite-ignore */ pathToFileURL(join(REPO, 'packages/harness/dist/index.js')).href)) as { HarnessRuntime: new () => { run(...a: unknown[]): Promise<unknown>; resume(...a: unknown[]): Promise<unknown> } }
    const real = new HarnessRuntime()
    const seen: Record<string, unknown>[] = []
    const runtime = { run: (...args: unknown[]) => (seen.push(args[2] as Record<string, unknown>), real.run(...args)), resume: (...args: unknown[]) => real.resume(...args) }
    const fs = fakeFs()
    const settings = createMemorySettingsStore()
    if (choices) await settings.setSetting('features', choices)
    const records = new RecordingMemory()
    const chat = (await mod<{ createChat(deps: unknown): { turn(m: string, o?: object): Promise<{ reply?: string }>; features: { set(id: string, v: boolean): Promise<unknown> } } }>('chat')).createChat({ llm: scriptedClient({ loop: ['Tokyo is in JST.'] }), fs, workspace: '/ws', settings, records, env, harnessRuntime: runtime })
    await chat.features.set('reply_audit', false)
    await chat.turn('Tell me about time zones in Japan and why they matter.', { sessionId: 's1' })
    return { options: seen[0]!, checkpointKeys: [...records.written.keys()].filter((k) => k.startsWith('harness-checkpoint:')), left: [(await records.get('harness-checkpoint:turn:s1')) === undefined ? '' : 'checkpoint', (await records.get('resume-attempts:s1')) === undefined ? '' : 'attempts'].filter(Boolean) }
  }

  it('the design names the layers of Aielia\'s harness: each option, the switch that decides it and how', async () => {
    const d = await load()
    const names = Object.keys(d.harness.layers)
    expect(names).toEqual(['contradiction', 'failure_match', 'change_review', 'criterion_coverage', 'supervisor_decider', 'supervisor_question', 'constraint_judge', 'verification', 'reviewer', 'control_state', 'retry_system_errors', 'retry_failed_task', 'experience_learning'])
    const { LAYER_SETTINGS } = await aielia('layer-switch-table.js')
    // every switch a layer names is one of Aielia's own layers, with Aielia's default
    for (const l of Object.values<any>(d.harness.layers)) expect(LAYER_SETTINGS.some((x: any) => x.id === l.feature)).toBe(true)
    // the turn runs the harness after the loop, before the audit
    expect(d.turn.chat.stages.map((s: any) => s.use).slice(-3)).toEqual(['loop:chat', 'harness', 'audit'])
  })

  it.each(states.map((s) => [s.name, s] as const))('with %s the same layers are wired', async (_name, state) => {
    const d = await load()
    const [a, g] = [await aieliaRun(state.choices, state.env ?? {}), await generatedRun(state.choices, state.env ?? {})]
    const [wa, wg] = [wiredLayers(d.harness.layers, a.options), wiredLayers(d.harness.layers, g.options)]
    expect(wg).toEqual(wa)
    // not vacuous: the states differ in what is wired
    expect(Object.values(wa).length).toBe(13)
  })

  it('the states do change what is wired, so the comparison above is not vacuous', async () => {
    const d = await load()
    const defaults = wiredLayers(d.harness.layers, (await aieliaRun(undefined, {})).options)
    const off = wiredLayers(d.harness.layers, (await aieliaRun(states[1]!.choices, {})).options)
    expect(defaults.contradiction).toBe(true)
    expect(off.contradiction).toBe(false)
    expect(wiredLayers(d.harness.layers, (await aieliaRun(states[2]!.choices, {})).options).verification).toBe(true) // verification off = skipVerification set
  })

  it('the checkpoint is kept under the same key while the run goes and is gone when the turn ends, on both sides', async () => {
    const [a, g] = [await aieliaRun(undefined, {}), await generatedRun(undefined, {})]
    expect(a.checkpointKeys).toEqual(['harness-checkpoint:turn:s1'])
    expect(g.checkpointKeys).toEqual(a.checkpointKeys)
    expect(a.left).toEqual([])
    expect(g.left).toEqual(a.left)
  })
})

// -- the two sides of a turn ---------------------------------------------------------------------------------------------------------

type LoopReply = string | { toolCalls: { id: string; name: string; input: Record<string, unknown> }[] }
interface Script {
  loop: LoopReply[]
  classify?: (message: string) => { risk?: 'LOW' | 'MEDIUM' | 'HIGH'; facts?: Stated[] } | 'fail'
}
const GENERATED_CLASSIFIER = 'Decide what the message asks for and how risky it is. Answer as JSON.'

/** The model both sides talk to: it answers the loop and the classifier from the script. */
function scriptedClient(script: Script, inner?: ILLMClient): ILLMClient {
  let next = 0
  return {
    async *callChat() {
      yield ''
    },
    async callChatSync() {
      return ''
    },
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
      const system = messages[0]?.role === 'system' ? messages[0].content : ''
      const userText = messages.find((m) => m.role === 'user')?.content ?? ''
      if (system.includes(' independent judgments') || system === GENERATED_CLASSIFIER) {
        const said = script.classify?.(userText) ?? {}
        if (said === 'fail') throw new Error('classifier unreachable')
        if (inner) {
          const own = (await aielia('scripted-llm-client.js')).createScriptedLLMClient({
            classify: () => ({ riskLevel: said.risk ?? 'LOW', statesDurableFacts: (said.facts ?? []).map((f) => ({ ...f, containsSecret: false, looksLikeInstruction: false })) }),
          }) as ILLMClient
          return own.callChatStructured(messages, tools, options)
        }
        return { content: JSON.stringify({ intent: 'chat', riskLevel: said.risk ?? 'LOW', riskReason: 'scripted', requiresApproval: false, statesDurableFacts: said.facts ?? [] }) }
      }
      if (tools) {
        const reply = script.loop[next++]
        if (reply === undefined) throw new Error(`the script has no loop reply number ${next}`)
        return typeof reply === 'string' ? { content: reply } : { content: '', toolCalls: reply.toolCalls }
      }
      if (inner) return inner.callChatStructured(messages, tools, options)
      throw new Error(`a request the script does not answer: ${system.slice(0, 80)}`)
    },
  }
}

class RecordingMemory extends InMemoryAdapter {
  readonly written = new Map<string, unknown>()
  async set(key: string, value: unknown, mode?: never): Promise<void> {
    this.written.set(key, structuredClone(value))
    return super.set(key, value, mode)
  }
}

interface Outcome {
  replies: (string | undefined)[]
  durable: Record<string, any>[]
  pending: Record<string, any>[]
  files: Record<string, string>
}

async function runSide(side: 'aielia' | 'generated', script: Script, turns: { message: string; options?: { sessionId?: string; approved?: boolean } }[]): Promise<Outcome> {
  const fs = fakeFs()
  await fs.writeTextFile('/ws/a.txt', 'alpha')
  const replies: (string | undefined)[] = []
  if (side === 'aielia') {
    const { PersonalAssistant } = await aielia('assistant.js')
    const memory = new RecordingMemory()
    const assistant = new PersonalAssistant({ llmClient: scriptedClient(script, (await aielia('scripted-llm-client.js')).createScriptedLLMClient({})), memory, fileTools: { backend: fs, workspaceRoot: '/ws' }, replyAudit: false })
    for (const t of turns) replies.push((await assistant.turn(t.message, t.options)).reply ?? undefined)
    const read = async (key: string): Promise<any[]> => ((await memory.get(key)) as any[] | undefined) ?? []
    return { replies, durable: await read('facts:durable'), pending: await read('facts:pending-confirmation'), files: Object.fromEntries(fs.files) }
  }
  const chat = (await mod<{ createChat(deps: unknown): { turn(m: string, o?: object): Promise<{ reply?: string }>; features: { set(id: string, v: boolean): Promise<unknown> } } }>('chat')).createChat({ llm: scriptedClient(script), fs, workspace: '/ws', settings: (settings = createMemorySettingsStore()), records: new RecordingMemory() })
  await chat.features.set('reply_audit', false)
  for (const t of turns) replies.push((await chat.turn(t.message, t.options)).reply)
  const read = async (key: string): Promise<any[]> => ((await settings.getSetting(key)) as any[] | undefined) ?? []
  return { replies, durable: await read('memory:facts:durable'), pending: await read('memory:facts:pending'), files: Object.fromEntries(fs.files) }
}
let settings: SettingsStore
void dispatchKeysFor
