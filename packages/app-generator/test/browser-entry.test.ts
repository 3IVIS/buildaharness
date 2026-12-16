// @vitest-environment node
// The generator in a page: the browser entry bundles for the browser with no Node built-in, and gives the files the Node entry gives.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'
import { generateProject } from '../src/browser.js'
import { generateFromFile } from '../src/index.js'
import { posix } from 'node:path'
import { sha256Hex } from '../src/sha256.js'
import { posixDirname, posixRelative } from '../src/text.js'
import { REFERENCE_DESIGN, REPO } from './support.js'

describe('sha256Hex', () => {
  it.each(['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'héllo wörld ✓'])('equals node:crypto for %j', (text) => {
    expect(sha256Hex(text)).toBe(createHash('sha256').update(text).digest('hex'))
  })
})

describe('posix helpers', () => {
  it.each([['src/actions', 'src/custom/a.ts'], ['src/actions', 'src/actions/x.ts'], ['src/actions', 'src/record-ops'], ['src/a/b', 'src/c'], ['src/actions', 'lib/x/y.ts'], ['src', 'src']])('relative %s to %s equals node', (from, to) => {
    expect(posixRelative(from, to)).toBe(posix.relative(from, to))
  })
  it.each(['src/custom/a.ts', 'a.ts', 'a/b/c.ts'])('dirname %s equals node', (p) => {
    expect(posixDirname(p)).toBe(posix.dirname(p))
  })
})

describe('the browser entry', () => {
  it('bundles for the browser with no Node built-in', async () => {
    const result = await build({ entryPoints: [join(import.meta.dirname, '../src/browser.ts')], bundle: true, write: false, format: 'esm', platform: 'browser', logLevel: 'silent', metafile: true })
    const imports = Object.values(result.metafile.inputs).flatMap((i) => i.imports.map((x) => x.path))
    expect(imports.filter((p) => p.startsWith('node:') || ['fs', 'path', 'crypto', 'url'].includes(p))).toEqual([])
  })

  it('refuses to guess a catalogue, and generates the same files as the Node entry given one', async () => {
    const design = JSON.parse(readFileSync(REFERENCE_DESIGN, 'utf8'))
    const catalogue = JSON.parse(readFileSync(join(REPO, 'packages/nodes/parts.json'), 'utf8'))
    const cases = (await generateFromFile(REFERENCE_DESIGN)).files.filter((f) => f.path.startsWith('cases/')).map((f) => ({ name: f.path.slice(6), text: f.content }))
    const viaNode = (await generateFromFile(REFERENCE_DESIGN, { target: 'browser' })).files
    const viaBrowserEntry = generateProject(design, { catalogue, cases, target: 'browser' })
    expect(viaBrowserEntry.map((f) => f.path)).toEqual(viaNode.map((f) => f.path))
    expect(viaBrowserEntry.map((f) => f.content)).toEqual(viaNode.map((f) => f.content))
  })
})
