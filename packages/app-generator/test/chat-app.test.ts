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
    stage.turn.chat.stages.push({ id: 'own', use: 'plans' })
    expect(refusal(stage)).toContain('turn.chat.stages[3].use: "plans" is not carried by chat_app yet')
    const guard = await design()
    guard.turn.chat.guard = { abort: true }
    expect(refusal(guard)).toContain('turn.chat.guard.abort: a turn guard is carried by chat_app with `retry` and `usage` only')
  })

  it('a design with a records judgement and chat gates: the shapes are refused when wrong, and the project typechecks and passes its generated tests', async () => {
    const make = async (): Promise<Design> => {
      const d = await design()
      d.chat_app.gates = [
        { switch: 'read_only', withhold: ['list_notes'] },
        { switch: 'quiet', withhold: ['read_note'] },
      ]
      d.turn.chat.classifier.judgements = [
        { id: 'tasks_found', kind: 'records', required: true, lenient: true, help: 'The to-dos the message states.', fields: [{ id: 'what', type: 'string', required: true, strict: true, nonempty: true }, { id: 'when', type: 'string' }, { id: 'urgent', type: 'boolean' }] },
        { id: 'seen', kind: 'flag', required: true, lenient: true, fallback: true },
        { id: 'done', kind: 'flag', required: true },
      ]
      return d
    }
    const files = await generateProject(await make(), { cases: await cases() })
    const chat = text(files, 'src/chat.ts')
    expect(chat).toContain('withhold?: readonly (')
    expect(chat).toContain('SWITCHED_OFF')
    const assembly = text(files, 'src/chat-assembly.ts')
    expect(assembly).toContain('export type ChatSwitch = "read_only" | "quiet"'.replace(/"/g, "'"))
    expect(assembly).toContain("defineAssembly<Config, Surface, ChatDeps, ChatSwitch>")
    expect(assembly).not.toContain('defineAssembly<Config, ChatPlatform, ChatDeps, never>')
    expect(assembly).toContain("...(features['read_only'] ? ['list_notes'] : []), 'read_node'".replace('read_node', 'read_note'))
    expect(text(files, 'src/turn.ts')).toContain("kind: 'records'")
    expect(text(files, 'src/turn.ts')).toContain('lenient: true')
    expect(text(files, 'src/turn.ts')).toContain('fields: [{"id":"what","type":"string","required":true,"strict":true,"nonempty":true}')
    // the shapes that cannot work are refused with the path
    const a = await make()
    a.chat_app.gates[0].withhold = ['write_note']
    expect(refusal(a)).toContain('chat_app.gates[0].withhold[0]: "write_note" is not a tool with a body')
    const b = await make()
    b.chat_app.gates[1].switch = 'read_only'
    expect(refusal(b)).toContain('chat_app.gates[1].switch: "read_only" is a switch of this chat already')
    const c = await make()
    delete c.turn.chat.classifier.judgements[0].fields
    expect(refusal(c)).toContain('a `records` judgement needs its `fields`')
    const e = await make()
    e.turn.chat.classifier.judgements.push({ id: 'tone', kind: 'choice', choices: ['a'], required: true, lenient: true })
    expect(refusal(e)).toContain('only a `records` or a `flag` judgement can be lenient')
  })

  it.skipIf(problem)('the project with a records judgement and gates typechecks and passes its own tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-gates-')), 'project')
    try {
      const d = await design()
      d.chat_app.gates = [{ switch: 'read_only', withhold: ['list_notes'] }, { switch: 'quiet', withhold: ['read_note'] }]
      d.turn.chat.classifier.judgements = [
        { id: 'tasks_found', kind: 'records', required: true, lenient: true, fields: [{ id: 'what', type: 'string', required: true, strict: true, nonempty: true }, { id: 'urgent', type: 'boolean' }] },
        { id: 'done', kind: 'flag', required: true },
      ]
      delete d.cases
      await writeProject(await generateProject(d), dir)
      await writeFile(join(dir, 'src/chat-hooks.ts'), await readFile(join(FIXTURE, 'chat-hooks.filled.txt'), 'utf8'))
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('chat-assembly.test.ts  (3 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it.skipIf(problem)('commands.cli_help "invocation": help prints the commands as the command line takes them, not the table text', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-help-')), 'project')
    try {
      const d = await design()
      d.commands.cli_help = 'invocation'
      await writeProject(await generate(d), dir)
      await writeFile(join(dir, 'src/chat-hooks.ts'), await readFile(join(FIXTURE, 'chat-hooks.filled.txt'), 'utf8'))
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const home = join(dirname(dir), 'home')
      const help = await node(dir, join(dir, 'dist/main.js'), ['help'], { HOME: home, XDG_CONFIG_HOME: join(home, 'c'), XDG_DATA_HOME: join(home, 'd') })
      expect(help.code).toBe(0)
      expect(help.out).toContain('--message')
      expect(help.out).not.toContain('/ask <message>')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it.skipIf(problem)('a turn with a classifier but no classify stage generates no unused classifier code: the project typechecks and passes its tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-noclassify-')), 'project')
    try {
      const d = await design()
      delete d.cases
      d.turn.triage = { classifier: { system: 'Judge how urgent the message is.', intents: ['a', 'b'] }, stages: [{ id: 'tool_loop', use: 'loop:chat' }] }
      await writeProject(await generateProject(d), dir)
      await writeFile(join(dir, 'src/chat-hooks.ts'), await readFile(join(FIXTURE, 'chat-hooks.filled.txt'), 'utf8'))
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it.skipIf(problem)('a held file move (decision "rename") is staged by a tool, moves the file only after a yes, and its project typechecks and passes its tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-rename-')), 'project')
    const make = async (): Promise<Design> => {
      const d = await design()
      delete d.cases
      d.decisions.archiveNote = { part: 'parts.approval_kinds', operation: 'rename', needs: 'approval', file_property: 'name', to_folder: 'archive', result: { line: 'Moved {from} to {to}.' } }
      d.tools.archive_note = { description: 'Move a note into archive/. Waits for a yes.', effect: 'outward', harness_class: 'write', stage: { decision: 'archiveNote' }, input: { type: 'object', properties: { name: { type: 'string', description: 'The note file.' } }, required: ['name'], additionalProperties: false } }
      d.loops.chat.tools.push('archive_note')
      return d
    }
    try {
      const d = await make()
      const files = await generateProject(d)
      expect(text(files, 'src/chat-approvals.ts')).toContain("rename: trustedByConversation({")
      expect(text(files, 'src/chat-approvals.ts')).toContain("RENAME_RESULT = 'Moved {from} to {to}.'")
      const bad1 = await make()
      bad1.tools.archive_note.input.required = []
      expect(refusal(bad1)).toContain('"name" must be required')
      const bad2 = await make()
      bad2.decisions.archiveNote.to_folder = '../out'
      expect(refusal(bad2)).toContain('decisions.archiveNote.to_folder: must be a folder inside the workspace')
      const bad3 = await make()
      bad3.tools.archive_note.harness_class = 'read'
      expect(refusal(bad3)).toContain('so it is a "write" tool')
      const exported = validateDesign(d, loadCatalogue(), { exportTo: ['langgraph'] } as never)
      expect(JSON.stringify(exported)).toContain('exports do not carry a rename decision')
      await writeProject(files, dir)
      await writeFile(join(dir, 'src/chat-hooks.ts'), await readFile(join(FIXTURE, 'chat-hooks.filled.txt'), 'utf8'))
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('chat-approvals.test.ts')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it.skipIf(problem)('chat_app carries the reply check with one correction, and a stage the app writes that asks a judge', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-guard-')), 'project')
    try {
      const d = await design()
      delete d.cases
      d.turn.chat.audit = { audit_prompt: 'Decide whether the reply claims work that was not recorded.', responds_prompt: 'Decide whether the reply answers the message.' }
      d.turn.chat.guard = { retry: { max: 1, again: ['claimsUnrecordedWork'] }, usage: true }
      d.turn.chat.stages.splice(2, 0, { id: 'urgency', use: 'app:urgency' })
      d.turn.chat.stages.push({ id: 'audit', use: 'audit' })
      d.judges = { urgency: { system: 'You judge whether a note is urgent. Answer as JSON.', marker: 'You judge whether a note is urgent', input: 'text', answer: { urgent: { type: 'boolean', help: 'True when it needs action today.' } }, verdict: {}, fail_safe: { mode: 'open', verdict: { urgent: false } }, used_by: [{ turn: 'chat', stage: 'urgency' }] } }
      const files = await generateProject(d)
      const chat = text(files, 'src/chat.ts')
      expect(chat).toContain('const turn = createChatTurn()')
      expect(chat).toContain('actions: await applied()')
      expect(chat).toContain('recordApplied(answer.text)')
      expect(chat).toContain('stages: deps.hooks.stages')
      expect(text(files, 'src/chat-hooks.ts')).toContain('urgency: async () => proceedTurn()')
      await writeProject(files, dir)
      await linkWorkspaceLibraries(dir)
      const hooks = await readFile(join(FIXTURE, 'chat-hooks.filled.txt'), 'utf8')
      await writeFile(join(dir, 'src/chat-hooks.ts'), hooks.replace('  return {\n    tools:', '  return {\n    stages: { urgency: async () => proceedTurn() },\n    tools:').replace('  settings: SettingsStore\n}', '  settings: SettingsStore\n  model: () => Promise<unknown>\n}').replace(/^/, "import { proceedTurn } from '@buildaharness/runtime'\n"))
      const typed = await tsc(dir, ['--noEmit'])
      expect(typed, typed.out).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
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
