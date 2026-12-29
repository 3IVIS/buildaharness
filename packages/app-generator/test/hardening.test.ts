// @vitest-environment node
// Faults found by generating from unusual designs and targets, each kept as a test.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { generateFromFile, generateProject, writeProject, GENERATE_TARGETS, type GeneratedFile, type GenerateTarget } from '../src/index.js'
import { documentDesign, documentCases, type Design } from './designs.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 })

const problem = libraryProblem()
const PACKAGE = join(REPO, 'packages/app-generator')
const EXAMPLES = ['meeting-minutes/design/meeting-minutes', 'note-editor/design/note-editor', 'notes/design/note-check', 'reading-list/design/reading-list', 'ticket-desk/design/ticket-desk'].map((p) => join(PACKAGE, 'examples', `${p}.app.json`))
const CHAT = join(PACKAGE, 'test/fixtures/chat-app/chat-app.app.json')
const SWITCHES = join(PACKAGE, 'test/fixtures/switches/switch-demo.app.json')
const RECORD_OPS = ['plan-ops', 'write-ops'].map((n) => join(REPO, 'packages/aielia/design', `${n}.app.json`))

/** Relative imports that name a file the project does not have. */
function missingImports(files: GeneratedFile[]): string[] {
  const paths = new Set(files.map((f) => f.path))
  return files
    .filter((f) => f.path.endsWith('.ts'))
    .flatMap((f) =>
      [...f.content.matchAll(/^(?:import|export)\b[^'"\n]*?(?:\n[^'"]*?)??from '(\.[^']+)\.js'/gm)]
        .map((m) => posix.join(posix.dirname(f.path), m[1]!))
        .filter((to) => !paths.has(`${to}.ts`))
        .map((to) => `${f.path} imports ${to}.ts`),
    )
}

async function typecheck(design: string, target: GenerateTarget): Promise<void> {
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-hardening-')), 'project')
  try {
    await writeProject((await generateFromFile(design, { target })).files, dir)
    await linkWorkspaceLibraries(dir)
    expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
  } finally {
    await rm(dirname(dir), { recursive: true, force: true })
  }
}

describe('every target writes a whole project', () => {
  it.each([...EXAMPLES, CHAT, SWITCHES])('%s imports only files it writes, for node, browser and both', async (design) => {
    for (const target of GENERATE_TARGETS) expect(missingImports((await generateFromFile(design, { target })).files), target).toEqual([])
  })

  it('a chat app for the browser has no command-line test', async () => {
    const { files } = await generateFromFile(CHAT, { target: 'browser' })
    expect(files.find((f) => f.path === 'test/chat.test.ts')!.content).not.toContain('runCli')
  })

  it.skipIf(problem).each([
    ['a chat app, browser only', CHAT, 'browser'],
    ['a design with no cases, both', SWITCHES, 'both'],
    ['record operations alone (plan)', RECORD_OPS[0]!, 'node'],
    ['record operations alone (write)', RECORD_OPS[1]!, 'node'],
  ] as const)('%s typechecks', async (_name, design, target) => {
    await typecheck(design, target)
  })
})

describe('a design with nothing to start', () => {
  it.skipIf(problem)('passes its own browser test', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-hardening-')), 'project')
    try {
      await writeProject((await generateFromFile(join(PACKAGE, 'test/fixtures/judges/judges-demo.app.json'), { target: 'both' })).files, dir)
      await linkWorkspaceLibraries(dir)
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})

describe('names the generated code cannot use are refused, not written', () => {
  const refused = (design: Design): string => {
    try {
      generateProject(design, { cases: documentCases() })
    } catch (e) {
      return (e as Error).message
    }
    return ''
  }
  const renamed = async (from: string, to: string): Promise<Design> =>
    JSON.parse((await readFile(join(PACKAGE, 'examples/notes/design/note-check.app.json'), 'utf8')).replace(new RegExp(`(?<![A-Za-z])${from}(?![A-Za-z_])`, 'g'), to))

  it.each(['fs', 'model', 'session', 'platform', 'chat'])('an action called %s', async (name) => {
    const design = await renamed('notes', name)
    expect(() => generateProject(design, { cases: [{ name: 'a.json', text: '{}' }] })).toThrow(/the generated code uses itself/)
  })

  it.each(['input', 'deps', 'ctx'])('a judgement called %s', (name) => {
    const d = documentDesign()
    const text = JSON.stringify(d).replaceAll('needs_action', name)
    expect(refused(JSON.parse(text))).toContain('the generated code uses itself')
  })

  it.each(['isPrototypeOf', 'propertyIsEnumerable'])('a setting called %s', (name) => {
    const d = documentDesign()
    d.settings[name] = { type: 'string' }
    expect(refused(d)).toContain('every object already has')
  })

  it('a port whose constant would be the app identity', () => {
    const d = documentDesign()
    d.ports.identity = { ...d.ports.docs }
    expect(refused(d)).toContain('IDENTITY')
  })
})

describe('the two fields that were written into code', () => {
  const load = async (name: string): Promise<Design> => JSON.parse(await readFile(join(PACKAGE, `examples/${name}/design/${name}.app.json`), 'utf8'))

  it('to_folder is a folder name', async () => {
    const d = await load('ticket-desk')
    d.decisions.closeTicket.to_folder = "x')); process.exit(1); (('"
    expect(() => generateProject(d)).toThrow(/decisions\.closeTicket\.to_folder: must be a folder name/)
  })

  it('texts.id_prefix is letters, digits, - and _', async () => {
    const d = await load('meeting-minutes')
    d.texts.id_prefix = '`+process.exit(1)+`'
    expect(() => generateProject(d)).toThrow(/texts\.id_prefix: must be letters/)
  })
})

describe('a yes is bound to what was shown', () => {
  it('the generated answer approves with the fingerprint stored when the action was held', async () => {
    const { files } = await generateFromFile(join(PACKAGE, 'examples/ticket-desk/design/ticket-desk.app.json'))
    const code = files.find((f) => f.path === 'src/chat-approvals.ts')!.content
    expect(code).toContain('chatPendingCodec({ formatVersion: 2 })')
    expect(code).toContain('const pending = await store.get(id)')
    expect(code).not.toContain('const pending = await approvals.get(id)')
    // the behaviour itself is in the project's own tests, which ticket-desk.test.ts and chat-app.test.ts run
    expect(files.find((f) => f.path === 'test/chat-approvals.test.ts')!.content).toContain('changed after it was shown')
  })
})
