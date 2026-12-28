// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectFromDesign, packProject } from '@buildaharness/project'
import { loadPartCatalogue } from '@buildaharness/project/node'
import { main } from '../src/cli.js'

const REPO = resolve(import.meta.dirname, '../../..')
const DESIGN = join(REPO, 'packages/doc-triage-reference/design/doc-triage.app.json')

async function run(...argv: string[]) {
  let out = ''
  let err = ''
  const code = await main(argv, (t) => void (out += t), (t) => void (err += t))
  return { code, out, err }
}

describe.skipIf(!existsSync(DESIGN))('bah', () => {
  it('says how to use it, and refuses what it does not know', async () => {
    expect((await run('--help')).out).toContain('bah <command> [project]')
    expect((await run('frobnicate', 'x')).code).toBe(2)
    expect((await run('inspect')).code).toBe(2)
  })

  it('doctor reports this machine and never shows a key', async () => {
    const saved = process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_API_KEY = 'sk-ant-secret-value'
    try {
      const r = await run('doctor')
      expect(r.code).toBe(0)
      expect(r.out).toContain('Node.js')
      expect(r.out).toContain('ANTHROPIC_API_KEY set (value not shown)')
      expect(r.out).not.toContain('sk-ant-secret-value')
      delete process.env.ANTHROPIC_API_KEY
      delete process.env.OPENAI_API_KEY
      delete process.env.OPENROUTER_API_KEY
      const none = await run('doctor')
      expect(none.code).toBe(0)
      expect(none.out).toContain('note  Model key')
      expect(none.out).not.toContain('FAIL')
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = saved
    }
  })

  it('says plainly when a project cannot be opened', async () => {
    const r = await run('inspect', '/no/such/project.bah')
    expect(r.code).toBe(1)
    expect(r.err).toContain('no such file or folder')
  })

  it('inspects a project file and tests its cases with the code a page runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bah-cli-'))
    try {
      const design = JSON.parse(readFileSync(DESIGN, 'utf8'))
      const casesDir = join(REPO, 'packages/doc-triage-reference/cases')
      const { readdirSync } = await import('node:fs')
      const cases = readdirSync(casesDir).filter((f) => f.endsWith('.json')).map((name) => ({ name, text: readFileSync(join(casesDir, name), 'utf8') }))
      const packed = packProject(projectFromDesign(design, { name: 'doc-triage', cases }), { catalogue: loadPartCatalogue() })
      if (!packed.ok) throw new Error(JSON.stringify(packed.issues))
      const file = join(dir, 'doc.bah')
      await writeFile(file, packed.bytes)

      // unpack to a folder, pack it again, and the folder opens like the file; nothing is overwritten
      const folder = join(dir, 'unpacked')
      expect((await run('unpack', file, folder)).code).toBe(0)
      expect((await run('unpack', file, folder)).err).toContain('is not empty')
      expect((await run('inspect', folder)).out).toContain('Actions:')
      const again = join(dir, 'again.bah')
      expect((await run('pack', folder, '--out', again)).code).toBe(0)
      expect((await run('pack', folder, '--out', again)).err).toContain('already exists')

      // the same project against itself changes nothing; against a design that cannot do what the cases ask, it breaks them
      const same = await run('compare', file, file)
      expect(same.code).toBe(0)
      expect(same.out).toContain('0 newly failing')

      // a changed prompt is a change the cases see: the scripted model answers by the prompt it is given
      const changed = packProject(projectFromDesign(JSON.parse(JSON.stringify(design).replace('You review documents', 'You skim documents')), { name: 'doc-triage', cases }), { catalogue: loadPartCatalogue() })
      if (!changed.ok) throw new Error(JSON.stringify(changed.issues))
      const other = join(dir, 'changed.bah')
      await writeFile(other, changed.bytes)
      const diff = await run('compare', file, other)
      expect(diff.code).toBe(1)
      expect(diff.out).toMatch(/[1-9]\d* newly failing/)

      const inspected = await run('inspect', file)
      expect(inspected.code).toBe(0)
      expect(inspected.out).toContain('Actions:')
      expect(inspected.out).toContain('Cases: ' + cases.length)

      const tested = await run('test', file)
      expect(tested.err).toBe('')
      expect(tested.out).toContain(`All ${cases.length} cases pass.`)
      expect(tested.code).toBe(0)

      // the app itself: its own command line answers help with 0, and refuses what it does not know with 2
      expect((await run('run', file, '--help')).code).toBe(0)
      expect((await run('run', file, '--no-such-thing')).code).toBe(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('runs the cases of a chat app, and says when a case may fail only because files left for a person are stand-ins', async () => {
    const dir = join(REPO, 'packages/app-generator/examples/ticket-desk')
    if (!existsSync(join(dir, 'design/ticket-desk.app.json'))) return
    const { readdirSync } = await import('node:fs')
    const tmp = await mkdtemp(join(tmpdir(), 'bah-chat-'))
    try {
      const design = JSON.parse(readFileSync(join(dir, 'design/ticket-desk.app.json'), 'utf8'))
      const cases = readdirSync(join(dir, 'cases')).sort().map((name) => ({ name, text: readFileSync(join(dir, 'cases', name), 'utf8') }))
      const packed = packProject(projectFromDesign(design, { cases }))
      if (!packed.ok) throw new Error(JSON.stringify(packed.issues))
      const file = join(tmp, 'ticket-desk.bah')
      await writeFile(file, packed.bytes)
      const r = await run('test', file)
      // its own tests supply the hand-written hooks; here they are stand-ins, so the case that needs them fails and the note says why
      expect(r.out).toContain('cases fail')
      expect(r.out).toContain('src/chat-hooks.ts for a person to write')
      expect(r.code).toBe(1)
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  }, 120_000)
})

describe('bah gateway', () => {
  it('ends each startup line and each decision line with a newline', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bah-gw-'))
    const policy = join(dir, 'policy.json')
    await writeFile(policy, '{ "default": "deny", "tools": { "read_file": "allow" } }')
    let out = ''
    const done = main(['gateway', '--policy', policy], (t) => void (out += t))
    for (let i = 0; i < 100 && !out.includes('Bearer token'); i++) await new Promise((r) => setTimeout(r, 20))
    const [, url] = /listening on (\S+)\n/.exec(out)!
    const [, token] = /Bearer token: (\S+)\n/.exec(out)!
    await fetch(`${url}/v1/tool-calls`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'a', tool: 'read_file', input: {} }) })
    expect(out).toMatch(/\nallowed read_file \(.*\)\n$/)
    process.emit('SIGINT')
    expect(await done).toBe(0)
    await rm(dir, { recursive: true, force: true })
  })
})
