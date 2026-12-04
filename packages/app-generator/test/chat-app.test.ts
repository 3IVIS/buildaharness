// @vitest-environment node
// The chat entry point (`chat_app`): a design with a turn, loops, memory and commands generates an app that runs, not only its parts. The
// fixture is the small notes assistant a newcomer had to wire by hand (src/desk.ts and four files more); here only the two tool bodies are
// written (test/fixtures/chat-app/chat-hooks.filled.txt goes into src/chat-hooks.ts). Also: the faults that newcomer found.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateProject, loadCatalogue, writeProject, type GeneratedFile } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, node, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/chat-app')
const problem = libraryProblem()
type Design = Record<string, any>

const design = async (): Promise<Design> => JSON.parse(await readFile(join(FIXTURE, 'chat-app.app.json'), 'utf8'))
const cases = async () => Promise.all((await readdir(join(FIXTURE, 'cases'))).filter((n) => n.endsWith('.json')).map(async (name) => ({ name, text: await readFile(join(FIXTURE, 'cases', name), 'utf8') })))
const generate = async (d?: Design): Promise<GeneratedFile[]> => generateProject(d ?? (await design()), { cases: await cases() })
const text = (files: GeneratedFile[], path: string): string => files.find((f) => f.path === path)!.content
const refusal = (d: Design, withCases = false): string => {
  try {
    generateProject(d, { cases: withCases ? [] : [] })
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

describe('the chat entry point', () => {
  it('writes the chat, the actions over it, the command line and a stub for the tool bodies; no hand-written entry point is needed', async () => {
    const files = await generate()
    const paths = files.map((f) => f.path)
    for (const p of ['src/chat.ts', 'src/chat-hooks.ts', 'src/main.ts', 'src/actions/ask.ts', 'src/actions/approve.ts', 'src/actions/decline.ts', 'src/actions/confirm-fact.ts', 'src/actions/reject-fact.ts', 'test/chat.test.ts', 'test/cases.test.ts', 'src/model.ts']) expect(paths).toContain(p)
    expect(files.filter((f) => f.yours).map((f) => f.path)).toEqual(['src/chat-hooks.ts'])
    expect(text(files, 'src/chat.ts')).toContain('export function createChat(')
    expect(text(files, 'src/chat.ts')).toContain('runChatTurn(')
    expect(text(files, 'src/model.ts')).toContain('llm: ILLMClient')
    // the model is the capped client, the tool body stub says it is not written, and a held write goes through the generated approvals
    expect(text(files, 'src/model.ts')).toContain('createCappedClient')
    expect(text(files, 'src/chat-hooks.ts')).toContain('is not written yet')
    expect(text(files, 'src/chat.ts')).toContain('createChatApprovals(')
    // the chat is assembled by the shared assembly: buildOptions over defineAssembly, and the platform adapter the app hands it
    expect(paths).toContain('src/chat-assembly.ts')
    expect(paths).toContain('test/chat-assembly.test.ts')
    expect(text(files, 'src/chat-assembly.ts')).toContain('export const buildOptions: (config: Config, platform: ChatPlatform) => ChatDeps = defineAssembly<Config, ChatPlatform, ChatDeps, never>({')
    expect(text(files, 'src/chat-assembly.ts')).toContain('export function chatPlatform(')
    expect(text(files, 'src/app.ts')).toContain('const chat = createChat(buildOptions(config, chatPlatform(platform, {')
    // the commands table is connected to the command line
    expect(text(files, 'src/cli.ts')).toContain("helpLines('cli')")
    expect(text(files, 'src/cli.ts')).toContain('words.join')
    // memory follows its feature
    expect(text(files, 'src/memory.ts')).toContain("const enabled = (): boolean => ports.features?.featureOn('memory' as never) === true")
    expect(text(files, 'src/memory.ts')).toContain('if (!enabled()) return')
  })

  it('writes the same bytes for the same design', async () => {
    const a = await generate()
    const b = await generate()
    expect(a).toEqual(b)
  })

  it('a loop does not offer a tool whose feature is off, and refuses a call to it instead of holding it for approval', async () => {
    const files = await generate()
    const loops = text(files, 'src/loops.ts')
    expect(loops).toContain('isDeclared: (name) => tools.some((t) => t.name === name)')
    expect(loops).toContain('offered.some((t) => t.name === c.name)')
    expect(text(files, 'test/loops.test.ts')).toContain('while its feature is off is refused, never run or held for approval')
  })

  it('a design without chat_app writes no chat assembly', async () => {
    const d = await design()
    delete d.chat_app
    delete d.cases
    delete d.commands
    expect(generateProject(d).map((f) => f.path).filter((p) => p.includes('chat-assembly'))).toEqual([])
  })

  it('a design with an empty `actions` and no chat_app generates', async () => {
    const d = await design()
    delete d.chat_app
    delete d.cases
    delete d.commands
    expect(() => generateProject(d)).not.toThrow()
  })

  it('the generated tests pass when memory.write_gate is true: the second fact carries its judgement', async () => {
    const files = await generate()
    expect((await design()).memory.write_gate).toBe(true)
    expect(text(files, 'test/memory.test.ts')).toContain("text: 'Dislikes mornings', source: 'model_inferred', durable: true, confidence: 'high', judgement: judged")
  })

  it('refuses what the chat cannot carry, with the design path', async () => {
    const noTurn = await design()
    noTurn.chat_app.turn = 'ghost'
    expect(refusal(noTurn)).toContain('chat_app.turn: "ghost" is not in turn')
    const noModel = await design()
    delete noModel.model
    expect(refusal(noModel)).toContain('chat_app: a chat app calls a model')
    const noWorkspace = await design()
    delete noWorkspace.chat_app.workspace_setting
    expect(refusal(noWorkspace)).toContain('chat_app.workspace_setting: a held write or shell command needs the folder it works in')
    const taken = await design()
    taken.custom_actions = { ask: { description: 'mine', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } }
    expect(refusal(taken)).toContain('custom_actions.ask: "ask" is made by chat_app')
    const row = await design()
    row.commands.table.push({ name: '/frobnicate', usage: '/frobnicate', description: 'Not a command of the command line.', surfaces: 'both' })
    expect(refusal(row)).toContain('commands.table[3].name: "/frobnicate" is not a command of the command line')
    const gate = await design()
    gate.memory.feature = 'ghost'
    expect(refusal(gate)).toContain('memory.feature: "ghost" is not a feature of the design')
    const stage = await design()
    stage.turn.chat.stages.push({ id: 'own', use: 'app:own' })
    expect(refusal(stage)).toContain('turn.chat.stages[3].use: "app:own" is not carried by chat_app yet')
  })

  it('exports refuse chat_app', async () => {
    const result = validateDesign(await design(), loadCatalogue(), { exportTo: ['langgraph'] } as never)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).toContain('exports do not carry `chat_app`')
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests, the cases of the design among them; its command line runs', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-app-')), 'project')
    try {
      await writeProject(await generate(), dir)
      await writeFile(join(dir, 'src/chat-hooks.ts'), await readFile(join(FIXTURE, 'chat-hooks.filled.txt'), 'utf8'))
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (13 tests)')
      expect(ran.out).toContain('chat.test.ts')
      expect(ran.out).toContain('chat-assembly.test.ts  (1 test)')
      const home = join(dirname(dir), 'home')
      const run = (args: string[]) => node(dir, join(dir, 'dist/main.js'), args, { HOME: home, XDG_CONFIG_HOME: join(home, 'c'), XDG_DATA_HOME: join(home, 'd') })
      const help = await run(['help'])
      expect(help.code).toBe(0)
      expect(help.out).toContain('/ask <message>')
      expect(help.out).toContain('/features [list|on <id>|off <id>]')
      expect((await run(['features', 'on', 'memory'])).out).toContain('memory is on.')
      const features = await run(['features', 'list'])
      expect(features.out).toMatch(/memory\s+on/)
      const ask = await run(['ask', 'what', 'is', 'in', 'my', 'notes'])
      expect(ask.out).toContain('No API key is set')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
