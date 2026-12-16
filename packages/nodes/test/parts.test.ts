// @vitest-environment node
// Fails when a shared part has no description, or a description names something that does not exist. The libraries are
// read with the TypeScript checker, not imported: this package may not import app-node (scripts/eslint-layers.mjs).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildPartsManifest, parts } from '../src/parts'
import type { JsonSchema } from '../src/registry'
import type { PartDescription, PartOperation } from '../src/parts/types'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const RUNTIME = 'packages/runtime/src'
const APP_NODE = 'packages/app-node/src'

const ENTRIES: Record<string, string> = {
  '@buildaharness/runtime': `${RUNTIME}/index.ts`,
  '@buildaharness/runtime/tool-server': `${RUNTIME}/tool-server.ts`,
  '@buildaharness/runtime/web': `${RUNTIME}/web.ts`,
  '@buildaharness/runtime/mail': `${RUNTIME}/mail.ts`,
  '@buildaharness/runtime/mail/testkit': `${RUNTIME}/mail-testkit.ts`,
  '@buildaharness/runtime/tool-args': `${RUNTIME}/tool-args.ts`,
  '@buildaharness/runtime/approval': `${RUNTIME}/approval.ts`,
  '@buildaharness/runtime/changes': `${RUNTIME}/changes.ts`,
  '@buildaharness/runtime/app': `${RUNTIME}/app.ts`,
  '@buildaharness/app-node': `${APP_NODE}/index.ts`,
}

/** Where shared parts live. A value exported from here needs a description. */
const isShared = (file: string): boolean =>
  file.startsWith(`${RUNTIME}/parts/`) ||
  file.startsWith(`${APP_NODE}/`) ||
  ['web.ts', 'web-address.ts', 'web-fetch.ts', 'web-html.ts', 'web-pinned.ts', 'tool-args.ts', 'map-list.ts', 'model-services.ts', 'spend.ts'].some((f) => file === `${RUNTIME}/${f}`)

/** Modules of a shared folder that export nothing public. */
const INTERNAL: Record<string, string> = {
  [`${RUNTIME}/parts/canonical.ts`]: 'canonical JSON and SHA-256, used inside parts; not exported by the library',
  [`${APP_NODE}/terminal.ts`]: 'a re-export of the terminal text functions, which moved to the runtime (parts.cli_terminal); kept so the old import path works',
  [`${APP_NODE}/atomic-write.ts`]: 'owner-only temp-file-and-rename write, used inside the two file-backed stores; not exported by the library',
}

/** Parts still being built, so not yet described: module path to what it is. Remove a line when its description is written. */
const PENDING: Record<string, string> = {}

const BUILTIN_ERRORS = ['Error', 'SyntaxError']

interface Exported {
  symbol: ts.Symbol
  value: boolean
  file: string
}

let checker: ts.TypeChecker
const entries = new Map<string, Map<string, Exported>>()

beforeAll(() => {
  const program = ts.createProgram(
    Object.values(ENTRIES).map((f) => join(ROOT, f)),
    {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      baseUrl: ROOT,
      paths: { '@buildaharness/runtime': [ENTRIES['@buildaharness/runtime']!], '@buildaharness/harness': ['packages/harness/src/index.ts'] },
    },
  )
  checker = program.getTypeChecker()
  for (const [name, file] of Object.entries(ENTRIES)) {
    const source = program.getSourceFile(join(ROOT, file))
    const module = source && checker.getSymbolAtLocation(source)
    const found = new Map<string, Exported>()
    for (const exported of module ? checker.getExportsOfModule(module) : []) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
      const declared = symbol.declarations?.[0]?.getSourceFile().fileName
      // `export type { X }` gives a type only, even where X is a class
      const typeOnly = (exported.declarations ?? []).some((d) => ts.isExportSpecifier(d) && (d.isTypeOnly || d.parent.parent.isTypeOnly))
      found.set(exported.name, { symbol, value: !typeOnly && !!(symbol.flags & ts.SymbolFlags.Value), file: declared ? relative(ROOT, declared) : '' })
    }
    entries.set(name, found)
  }
}, 120_000)

const anywhere = (name: string): Exported | undefined => {
  for (const found of entries.values()) if (found.has(name)) return found.get(name)
  return undefined
}

/** The members of a union, and of an array its element, without null and undefined. */
function flatten(type: ts.Type): ts.Type[] {
  const plain = checker.getNonNullableType(type)
  if (plain.isUnion()) return plain.types.flatMap(flatten)
  const element = checker.isArrayType(plain) ? checker.getTypeArguments(plain as ts.TypeReference)[0] : undefined
  return element ? flatten(element) : [plain]
}
const propertiesOf = (type: ts.Type): string[] => flatten(type).flatMap((t) => checker.getPropertiesOfType(t).map((p) => p.name))
const typeOf = (symbol: ts.Symbol): ts.Type => checker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration ?? symbol.declarations![0]!)
const awaited = (type: ts.Type): ts.Type => checker.getAwaitedType(type) ?? type

/** The signature of the operation, or what is wrong with naming it. */
function signatureOf(exported: Exported, method: string | undefined): ts.Signature | string {
  const [signature] = typeOf(exported.symbol).getCallSignatures()
  if (!signature) return 'is not a function'
  if (!method) return signature
  const member = awaited(signature.getReturnType()).getProperty(method)
  if (!member) return `returns nothing with a method "${method}"`
  return typeOf(member).getCallSignatures()[0] ?? `"${method}" is not a method`
}

const propertyNames = (schema: JsonSchema): string[] => {
  const items = schema.items as JsonSchema | undefined
  return Object.keys((items ?? schema).properties ?? {})
}
const inputNames = (operation: PartOperation): string[] => [...Object.keys(operation.input.properties ?? {}), ...operation.code.map((c) => c.name)]

/** Everything a description names that is not there. */
function problems(part: PartDescription): string[] {
  const out: string[] = []
  const found = entries.get(part.implementation.import)
  if (!found) return [`no library "${part.implementation.import}"`]
  const sources = new Set<string>()
  for (const name of part.implementation.exports) {
    const exported = found.get(name)
    if (!exported?.value) out.push(`${part.implementation.import} exports no value "${name}"`)
    else sources.add(exported.file)
  }
  const needType = (name: string | undefined, where: string) => {
    if (name === undefined || name === 'fetch') return
    const exported = found.get(name) ?? anywhere(name)
    if (!exported) out.push(`${where}: no exported type "${name}"`)
  }
  for (const name of part.implementation.types ?? []) {
    needType(name, 'types')
    const file = (found.get(name) ?? anywhere(name))?.file
    if (file) sources.add(file)
  }

  for (const operation of part.operations) {
    const label = operation.method ? `${operation.export}().${operation.method}` : operation.export
    const exported = part.implementation.exports.includes(operation.export) ? found.get(operation.export) : undefined
    if (!exported) {
      out.push(`operation ${label}: not among the part's exports`)
      continue
    }
    needType(operation.returns, label)
    for (const input of operation.code) needType(input.type, `${label} ${input.name}`)
    const signature = signatureOf(exported, operation.method)
    if (typeof signature === 'string') {
      out.push(`operation ${label}: ${signature}`)
      continue
    }
    const parameters = signature.getParameters()
    const accepted = new Set(parameters.flatMap((p) => [p.name, ...propertiesOf(typeOf(p))]))
    for (const name of inputNames(operation)) if (!accepted.has(name)) out.push(`${label}: takes no "${name}"`)
    if (operation.output) {
      const given = new Set(propertiesOf(awaited(signature.getReturnType())))
      for (const name of propertyNames(operation.output)) if (!given.has(name)) out.push(`${label}: gives no "${name}"`)
    }
  }

  const inputs = new Set(part.operations.flatMap(inputNames))
  for (const port of part.ports) {
    if (!inputs.has(port.name)) out.push(`port "${port.name}" is not an input of any operation`)
    needType(port.type, `port ${port.name}`)
  }
  for (const { field } of part.outsideText ?? []) {
    if (field !== '(value)' && !part.operations.some((o) => o.output && propertyNames(o.output).includes(field))) out.push(`outsideText: no output "${field}"`)
  }

  const text = [...sources].map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\n')
  for (const status of part.failure.statuses) if (!new RegExp(`\\b${status}\\b`).test(text)) out.push(`status "${status}" is not in the source`)
  for (const name of part.failure.throws) if (!BUILTIN_ERRORS.includes(name) && !anywhere(name)?.value) out.push(`throws unknown "${name}"`)

  if (part.docs) {
    const file = join(ROOT, part.docs.file)
    if (!existsSync(file)) out.push(`no file ${part.docs.file}`)
    else if (part.docs.heading && !readFileSync(file, 'utf8').split('\n').some((l) => l.replace(/^#+ /, '') === part.docs!.heading && l.startsWith('#'))) {
      out.push(`${part.docs.file} has no heading "${part.docs.heading}"`)
    }
  }

  for (const [framework, level] of Object.entries(part.support)) {
    const test = part.supportCases?.[framework as keyof PartDescription['support']]
    if (level === 'missing') {
      if (test) out.push(`${framework}: names a test but says missing`)
    } else if (!test || !existsSync(join(ROOT, test)) || !readFileSync(join(ROOT, test), 'utf8').includes(part.id)) {
      out.push(`${framework}: "${level}" needs a test file that names ${part.id}`)
    }
  }
  return out
}

describe('shared part descriptions', () => {
  it('describe every shared value export, once', () => {
    const described = parts.flatMap((p) => p.implementation.exports)
    expect(described.filter((name, i) => described.indexOf(name) !== i)).toEqual([])
    const missing = new Set<string>()
    for (const [library, found] of entries) {
      for (const [name, exported] of found) {
        if (exported.value && isShared(exported.file) && !PENDING[exported.file] && !described.includes(name)) missing.add(`${library}: ${name} (${exported.file})`)
      }
    }
    expect([...missing]).toEqual([])
  })

  it('leave no module of a shared folder out', () => {
    const covered = new Set<string>()
    for (const part of parts) {
      for (const name of [...part.implementation.exports, ...(part.implementation.types ?? [])]) {
        const exported = entries.get(part.implementation.import)?.get(name)
        if (exported) covered.add(exported.file)
      }
    }
    const modules = [`${RUNTIME}/parts`, APP_NODE].flatMap((dir) =>
      readdirSync(join(ROOT, dir))
        .filter((f) => f.endsWith('.ts') && !/\.(test|fixture)\.ts$/.test(f) && f !== 'index.ts')
        .map((f) => `${dir}/${f}`),
    )
    expect(modules.filter((m) => !covered.has(m) && !INTERNAL[m] && !PENDING[m])).toEqual([])
    expect([...Object.keys(INTERNAL), ...Object.keys(PENDING)].filter((m) => !modules.includes(m))).toEqual([])
  })

  it('have unique ids', () => {
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length)
  })

  it.each(parts.map((p) => [p.id, p] as const))('%s names only what exists', (_id, part) => {
    expect(problems(part)).toEqual([])
  })

  it('are caught when they name what does not exist', () => {
    const real = parts.find((p) => p.id === 'parts.judge_injection')!
    const wrong: PartDescription = {
      ...real,
      implementation: { ...real.implementation, exports: ['judgeInjection', 'judgeNothing'] },
      operations: [{ ...real.operations[0]!, input: { type: 'object', properties: { volume: {} } }, output: { type: 'object', properties: { verdict: {} } } }],
      ports: [{ name: 'client', type: 'NoSuchClient', description: '', required: true }],
      failure: { ...real.failure, statuses: ['exploded'], throws: ['NoSuchError'] },
      support: { ...real.support, mastra: 'full' },
      docs: { file: real.docs!.file, heading: 'No such heading' },
    }
    const found = problems(wrong).join('\n')
    for (const name of ['judgeNothing', 'volume', 'verdict', 'NoSuchClient', 'exploded', 'NoSuchError', 'mastra', 'No such heading']) expect(found).toContain(name)
  })

  it('agree with the per-part support table of spec/support.json', () => {
    const table = JSON.parse(readFileSync(join(ROOT, 'spec/support.json'), 'utf8')) as {
      runtimes: string[]
      parts: Record<string, Record<string, string>>
      part_cases?: Record<string, Record<string, string>>
    }
    // every part has a row, every row a part
    expect(Object.keys(table.parts).sort()).toEqual(parts.map((p) => p.id).sort())
    for (const part of parts) {
      const row = table.parts[part.id]!
      expect(Object.keys(row).sort(), part.id).toEqual([...table.runtimes].sort())
      // the description says what the table says, and cites the same test
      expect(part.support, part.id).toEqual(row)
      expect(part.supportCases ?? {}, part.id).toEqual(table.part_cases?.[part.id] ?? {})
      for (const [framework, level] of Object.entries(row)) {
        expect(['full', 'partial', 'missing'], `${part.id} ${framework}`).toContain(level)
        const file = table.part_cases?.[part.id]?.[framework]
        // a claim above `missing` names a test file that exists and names the part; nothing else is claimed
        if (level === 'missing') expect(file, `${part.id} ${framework}`).toBeUndefined()
        else {
          expect(file && existsSync(join(ROOT, file)), `${part.id} ${framework}: "${level}" needs a test file`).toBe(true)
          expect(readFileSync(join(ROOT, file!), 'utf8'), `${part.id} ${framework}`).toContain(part.id)
        }
      }
    }
    expect(Object.keys(table.part_cases ?? {}).filter((id) => !table.parts[id])).toEqual([])
  })

  it('give every code template once, and only where a step or decision can use it', () => {
    const templates = parts.flatMap((p) => (p.codegen ?? []).map((c) => ({ part: p, ...c })))
    expect(templates.map((t) => t.template).filter((t, i, all) => all.indexOf(t) !== i)).toEqual([])
    for (const t of templates) {
      expect(t.template.startsWith(`${t.use}.`), t.template).toBe(true)
      expect(t.part.role, t.template).toBe(t.use === 'wiring' ? 'wiring' : 'step')
      expect(t.part.operations.some((o) => o.export === t.operation && o.method === undefined), `${t.template}: no operation ${t.operation}`).toBe(true)
      const op = t.part.operations.find((o) => o.export === t.operation && o.method === undefined)!
      for (const key of t.supplied ?? []) expect(inputNames(op), `${t.template}: supplies unknown input ${key}`).toContain(key)
      for (const type of t.provides) expect(t.part.ports.some((p) => p.type === type), `${t.template}: no port of type ${type}`).toBe(true)
    }
  })

  it('match the committed parts.json', () => {
    const committed = JSON.parse(readFileSync(join(ROOT, 'packages/nodes/parts.json'), 'utf8'))
    // out of date? npm run gen:parts -w packages/nodes
    expect(committed).toEqual(JSON.parse(JSON.stringify(buildPartsManifest())))
  })
})
