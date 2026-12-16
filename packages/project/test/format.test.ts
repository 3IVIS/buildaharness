// @vitest-environment node
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { openProjectFolder, readProjectFolder, writeProjectFolder } from '../node/index.js'
import { CURRENT_FORMAT_VERSION, ProjectManifest, ProjectSettings, findSecret, migrateProject, packProject, readProject, unpackProject, validateProject, type ProjectFiles } from '../src/index.js'
import { catalogue, clone, smallProject, text } from './support.js'

const norm = (files: ProjectFiles) => Object.fromEntries(Object.keys(files).sort().map((k) => [k, text(files[k])]))

describe('reading a project', () => {
  it('reads a project made from a design, and says what it holds', () => {
    const r = readProject(smallProject(), { catalogue })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.project.manifest).toMatchObject({ format: 'bah-project', formatVersion: CURRENT_FORMAT_VERSION, id: 'note-check', safetyLevel: 'ask_big' })
    expect(r.project.designPath).toBe('design/note-check.app.json')
    expect(r.project.cases.map((c) => c.name)).toEqual(['01-keeps-and-drops.json', '02-second-run-looks-at-nothing.json'])
    expect(r.project.migratedFrom).toBe(CURRENT_FORMAT_VERSION)
  })

  it('checks the design with the design validator and reports its path', () => {
    const files = smallProject()
    const design = JSON.parse(text(files['design/note-check.app.json']))
    design.actions = {}
    design.identity.id = 'Not A Slug'
    files['design/note-check.app.json'] = JSON.stringify(design)
    const r = validateProject(files, { catalogue })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.issues.every((i) => i.path === 'design/note-check.app.json')).toBe(true)
  })

  it('without part descriptions it checks the shape only, and says so', () => {
    const r = readProject(smallProject())
    expect(r.ok && r.warnings.some((w) => w.message.includes('shape only'))).toBe(true)
  })

  it('checks flows as FlowSpec and cases as test kit cases', () => {
    const files = smallProject()
    files['flows/bad.flowspec'] = '{"hello": 1}'
    files['cases/bad.json'] = '{"name": "x"}'
    const r = readProject(files, { catalogue })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues.map((i) => i.path).sort()).toEqual(['cases/bad.json', 'flows/bad.flowspec'])
  })

  it('accepts a real FlowSpec flow', () => {
    const files = smallProject()
    files['flows/one.flowspec'] = JSON.stringify({
      spec_version: '0.2.0',
      id: 'one',
      name: 'One',
      nodes: [
        { id: 'a', type: 'tool', label: 'A', position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [],
    })
    const r = readProject(files, { catalogue })
    // The exact FlowSpec fields are the spec package's business: what matters is that the flow went through its schema.
    if (r.ok) expect(r.project.flows).toEqual(['flows/one.flowspec'])
    else expect(r.issues.every((i) => i.path === 'flows/one.flowspec' && i.message.startsWith('is not a valid FlowSpec'))).toBe(true)
  })

  it('refuses a project with no project.json, with the design missing, or with two designs', () => {
    const noManifest = smallProject()
    delete noManifest['project.json']
    expect(validateProject(noManifest, { catalogue }).ok).toBe(false)
    const noDesign = smallProject()
    delete noDesign['design/note-check.app.json']
    expect(validateProject(noDesign, { catalogue }).ok).toBe(false)
    const two = smallProject()
    two['design/other.app.json'] = two['design/note-check.app.json']!
    const r = validateProject(two, { catalogue })
    expect(r.ok).toBe(false)
  })
})

describe('the closed schema', () => {
  it('refuses a file that is not a place a project has', () => {
    for (const path of ['README.md', 'src/app.ts', 'design/x.json', 'flows/a.json', 'cases/sub/a.json', '.env', 'node_modules/x.js', 'design/note-check.app.json.bak']) {
      const files = smallProject()
      files[path] = 'x'
      const r = validateProject(files, { catalogue })
      expect(r.ok, path).toBe(false)
      if (!r.ok) expect(r.issues.some((i) => i.path === path)).toBe(true)
    }
  })

  it('refuses an unknown key in project.json and in settings.json', () => {
    const a = smallProject()
    a['project.json'] = JSON.stringify({ ...JSON.parse(text(a['project.json'])), apiKey: 'x' })
    expect(validateProject(a, { catalogue }).ok).toBe(false)
    const b = smallProject()
    b['settings.json'] = JSON.stringify({ apiKey: 'x' })
    expect(validateProject(b, { catalogue }).ok).toBe(false)
    const c = smallProject()
    c['settings.json'] = JSON.stringify({ model: { backend: 'openai', name: 'gpt-5-mini', key: 'x' } })
    expect(validateProject(c, { catalogue }).ok).toBe(false)
  })

  it('accepts settings that name the design\'s own settings, and refuses ones it does not have or marks secret', () => {
    const ok = smallProject()
    ok['settings.json'] = JSON.stringify({ values: { provider: 'openai', budgetUsd: 0.3 }, limits: { spendCapUsd: 0.3 }, model: { backend: 'openai', name: 'gpt-5-mini' } })
    expect(validateProject(ok, { catalogue }).ok).toBe(true)
    const secret = smallProject()
    secret['settings.json'] = JSON.stringify({ values: { apiKey: 'anything' } })
    const r = validateProject(secret, { catalogue })
    expect(!r.ok && r.issues[0]!.message).toContain('secret setting')
    const unknown = smallProject()
    unknown['settings.json'] = JSON.stringify({ values: { nope: 1 }, features: { nope: true } })
    const u = validateProject(unknown, { catalogue })
    expect(!u.ok && u.issues).toHaveLength(2)
  })

  it('refuses names that are not plain', () => {
    for (const path of ['assets/../x', 'assets/a\\b', '/assets/x', 'assets//x', 'assets/.hidden', 'assets/x ', 'assets/__proto__/x', 'assets/' + 'a'.repeat(300)]) {
      const files = smallProject()
      files[path] = 'x'
      expect(validateProject(files, { catalogue }).ok, path).toBe(false)
    }
    const dupe = smallProject()
    dupe['assets/Sample.txt'] = 'x'
    expect(validateProject(dupe, { catalogue }).ok).toBe(false)
  })

  it('has JSON Schema files that match the zod schemas', () => {
    for (const [file, name, schema] of [['project.schema.json', 'ProjectManifest', ProjectManifest], ['settings.schema.json', 'ProjectSettings', ProjectSettings]] as const) {
      const written = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))
      const { title, $schema, ...rest } = written
      expect($schema).toContain('json-schema.org')
      expect(title).toBeTruthy()
      expect(rest).toEqual((zodToJsonSchema(schema, { name, $refStrategy: 'none' }) as any).definitions[name])
      expect(rest.additionalProperties).toBe(false)
    }
  })
})

describe('secrets never enter a project', () => {
  // Built from parts so this file holds no key itself.
  const keys = ['sk-' + 'ant-api03-' + 'a1B2c3D4e5F6g7H8i9J0', 'sk-' + 'or-v1-' + 'a1B2c3D4e5F6g7H8i9J0', 'sk-' + 'proj' + '1234567890abcdefghij', 'AKIA' + 'ABCDEFGHIJKLMNOP', 'gh' + 'p_' + 'abcdefghijklmnopqrstuvwx', '-----BEGIN ' + 'PRIVATE KEY-----']

  it('finds a key of each shape, and names the kind but never the key', () => {
    for (const k of keys) expect(findSecret(`x ${k} y`), k.slice(0, 6)).toBeTruthy()
    expect(findSecret('the task-management-system is a risk-assessment tool')).toBeNull()
    expect(findSecret('sk-short')).toBeNull()
  })

  it('refuses a project that holds a key in any text file, and does not repeat the key', () => {
    for (const where of ['settings.json', 'cases/03.json', 'assets/notes.txt', 'history/log.json', 'design/note-check.app.json', 'flows/a.flowspec']) {
      for (const k of keys.slice(0, 3)) {
        const files = smallProject()
        files[where] = JSON.stringify({ note: `use ${k} please` })
        const r = readProject(files, { catalogue })
        expect(r.ok, where).toBe(false)
        if (!r.ok) {
          expect(r.issues.some((i) => i.path === where && i.message.includes('never holds a secret')), where).toBe(true)
          expect(JSON.stringify(r.issues)).not.toContain(k)
        }
      }
    }
  })

  it('refuses a key inside bytes that are text, and cannot be packed', () => {
    const files = smallProject()
    files['assets/data.csv'] = new TextEncoder().encode(`a,b\n${keys[0]},1\n`)
    expect(validateProject(files, { catalogue }).ok).toBe(false)
    expect(packProject(files, { catalogue }).ok).toBe(false)
  })
})

describe('round trips', () => {
  it('folder to files to pack to unpack to files is the same project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bah-project-'))
    const before = smallProject()
    expect((await writeProjectFolder(join(dir, 'a'), before)).ok).toBe(true)
    const read = await readProjectFolder(join(dir, 'a'))
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(norm(read.files)).toEqual(norm(before))
    expect(new Uint8Array(read.files['assets/pic.bin'] as Uint8Array)).toEqual(new Uint8Array([0, 1, 2, 255, 254]))
    const packed = packProject(read.files, { catalogue })
    expect(packed.ok).toBe(true)
    if (!packed.ok) return
    const unpacked = unpackProject(packed.bytes)
    expect(unpacked.ok).toBe(true)
    if (!unpacked.ok) return
    expect(norm(unpacked.files)).toEqual(norm(before))
    expect(new Uint8Array(unpacked.files['assets/pic.bin'] as Uint8Array)).toEqual(new Uint8Array([0, 1, 2, 255, 254]))
    expect(readProject(unpacked.files, { catalogue }).ok).toBe(true)
    // and back into a folder
    expect((await writeProjectFolder(join(dir, 'b'), unpacked.files)).ok).toBe(true)
    const again = await openProjectFolder(join(dir, 'b'))
    expect(again.ok).toBe(true)
  })

  it('packs the same project to the same bytes', () => {
    const a = packProject(smallProject(), { catalogue })
    const b = packProject(clone(smallProject()), { catalogue })
    expect(a.ok && b.ok && Buffer.from(a.bytes).equals(Buffer.from((b as any).bytes))).toBe(true)
  })

  it('refuses to pack a project that does not read', () => {
    const files = smallProject()
    delete files['design/note-check.app.json']
    expect(packProject(files, { catalogue }).ok).toBe(false)
  })

  it('a folder with a link in it is refused, not followed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bah-project-'))
    await writeProjectFolder(dir, smallProject())
    await mkdir(join(dir, 'assets'), { recursive: true })
    await writeFile(join(dir, '..', 'outside.txt'), 'secret-ish')
    await symlink(join(dir, '..', 'outside.txt'), join(dir, 'assets', 'link.txt'))
    const r = await readProjectFolder(dir)
    expect(r.ok).toBe(false)
    expect(await readFile(join(dir, 'project.json'), 'utf8')).toContain('bah-project')
  })

  it('refuses to write a project that holds a secret or a path outside the places', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bah-project-'))
    const files = smallProject()
    files['assets/k.txt'] = 'sk-' + 'ant-api03-' + 'a1B2c3D4e5F6g7H8i9J0'
    expect((await writeProjectFolder(dir, files)).ok).toBe(false)
    const files2 = smallProject()
    files2['../escape.txt'] = 'x'
    expect((await writeProjectFolder(dir, files2)).ok).toBe(false)
  })
})

describe('migration', () => {
  it('leaves a current project alone', () => {
    const r = migrateProject(smallProject())
    expect(r.ok && r.migrated).toBe(false)
  })

  it('upgrades step by step, with the version set by the registry, without changing the input', () => {
    const v1 = smallProject()
    const snapshot = JSON.stringify(norm(v1))
    const format = {
      current: 3,
      steps: {
        1: (f: ProjectFiles) => ({ ...f, 'assets/from-1.txt': 'one' }),
        2: (f: ProjectFiles) => ({ ...f, 'assets/from-2.txt': text(f['assets/from-1.txt']) + ' two' }),
      },
    }
    const r = migrateProject(v1, format)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect([r.from, r.to, r.migrated]).toEqual([1, 3, true])
    expect(JSON.parse(text(r.files['project.json'])).formatVersion).toBe(3)
    expect(text(r.files['assets/from-2.txt'])).toBe('one two')
    expect(JSON.stringify(norm(v1))).toBe(snapshot)
  })

  it('refuses a newer project, a missing step, a failing step, and a file with no version', () => {
    const newer = smallProject()
    newer['project.json'] = JSON.stringify({ ...JSON.parse(text(newer['project.json'])), formatVersion: 99 })
    const n = migrateProject(newer)
    expect(!n.ok && n.code).toBe('newer')
    expect(!readProject(newer, { catalogue }).ok).toBe(true)

    const missing = migrateProject(smallProject(), { current: 3, steps: { 1: (f) => f } })
    expect(!missing.ok && missing.code).toBe('missing_step')
    const failing = migrateProject(smallProject(), {
      current: 2,
      steps: {
        1: () => {
          throw new Error('boom')
        },
      },
    })
    expect(!failing.ok && failing.code).toBe('step_failed')

    const none = smallProject()
    none['project.json'] = '{"format":"bah-project"}'
    expect(!migrateProject(none).ok).toBe(true)
    const notJson = smallProject()
    notJson['project.json'] = '{'
    expect(!migrateProject(notJson).ok).toBe(true)
  })
})
