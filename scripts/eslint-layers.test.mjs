// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
import { LAYERS, importProblem } from './eslint-layers.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The layer errors the repository's own ESLint config gives for `code` written at `file`. */
async function lint(file, code) {
  const [result] = await new ESLint({ cwd: ROOT }).lintText(code, { filePath: join(ROOT, file) })
  return result.messages.filter((m) => m.ruleId === 'layers/direction').map((m) => m.message)
}

describe('dependency direction lint', () => {
  it.each([
    ['packages/harness/src/x.ts', "import { LLMClient } from '@buildaharness/runtime'\nexport type X = typeof LLMClient\n"],
    ['packages/runtime/src/x.ts', "export * from '@buildaharness/aielia'\n"],
    ['packages/runtime/src/x.ts', "export { a } from '@buildaharness/nodes'\n"],
    ['packages/nodes/src/x.ts', "export const load = () => import('@buildaharness/aielia')\n"],
    ['packages/nodes/src/x.ts', "export type X = import('@buildaharness/aielia').UserFact\n"],
    ['packages/aielia/src/x.ts', "import '@buildaharness/chat-ui'\n"],
    ['packages/aielia/src/x.test.ts', "import '../../chat-ui/src/App'\n"],
    ['spec/x.ts', "import '../packages/runtime/src/index'\n"],
    ['packages/harness/scripts/x.mjs', "const r = require('@buildaharness/runtime')\nexport default r\n"],
  ])('rejects an upward import in %s: %s', async (file, code) => {
    const messages = await lint(file, code)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('must not import')
  }, 30_000)

  it.each([
    ['packages/runtime/src/x.ts', "import '@buildaharness/harness'\nimport '@buildaharness/flow-spec/editor'\n"],
    ['packages/nodes/src/x.ts', "import '@buildaharness/runtime'\nimport '@buildaharness/harness'\nimport './registry'\n"],
    ['packages/aielia/src/x.ts', "import '@buildaharness/nodes'\nimport 'node:fs'\n"],
    ['packages/chat-ui/src/x.ts', "import '@buildaharness/aielia'\nimport '@buildaharness/nodes'\n"],
    ['packages/compiler/src/x.ts', "import '@buildaharness/nodes'\n"],
    ['packages/nodes/src/x.test.ts', "import 'node:fs'\n"],
  ])('accepts a downward import in %s: %s', async (file, code) => {
    expect(await lint(file, code)).toEqual([])
  }, 30_000)

  it('keeps platform imports out of the shared packages', () => {
    for (const from of ['harness', 'runtime', 'nodes']) {
      expect(importProblem(`packages/${from}/src/x.ts`, 'node:fs')).toContain('shared with the browser')
      expect(importProblem(`packages/${from}/src/x.ts`, 'path')).toContain('shared with the browser')
    }
  })

  it('rejects a package that has no place yet', () => {
    expect(importProblem('packages/aielia/src/x.ts', '@buildaharness/unheard-of')).toContain('no place')
  })

  it('has a place for every workspace package', () => {
    // tracked packages only: other folders on a developer's disk are not part of the repository
    const tracked = execFileSync('git', ['ls-files', 'packages/*/package.json'], { cwd: ROOT, encoding: 'utf8' })
    const missing = tracked
      .split('\n')
      .filter((file) => file.split('/').length === 3)
      .map((file) => file.split('/')[1])
      .filter((dir) => !LAYERS[`packages/${dir}`])
    expect(tracked).toContain('packages/aielia/package.json')
    expect(missing).toEqual([])
  })

  it('agrees with what the package.json files declare', () => {
    const units = Object.entries(LAYERS)
    const problems = []
    for (const [unit, { name, mayImport }] of units) {
      const file = join(ROOT, unit, 'package.json')
      if (name === null || !existsSync(file)) continue
      const manifest = JSON.parse(readFileSync(file, 'utf8'))
      if (manifest.name !== name) problems.push(`${unit}: named ${manifest.name}, the table says ${name}`)
      const declared = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((key) =>
        Object.keys(manifest[key] ?? {}),
      )
      for (const dep of declared) {
        const to = units.find(([, layer]) => layer.name === dep)?.[0]
        if (to && !mayImport.includes(to)) problems.push(`${unit}: declares ${dep}, which is not below it`)
      }
    }
    expect(problems).toEqual([])
  })

  it('has no cycle in the table', () => {
    const visit = (unit, path) => {
      expect(path).not.toContain(unit)
      for (const next of LAYERS[unit].mayImport) visit(next, [...path, unit])
    }
    for (const unit of Object.keys(LAYERS)) visit(unit, [])
  })
})
