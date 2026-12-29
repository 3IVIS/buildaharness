// @vitest-environment node
// A design is data. Whatever its strings and keys hold, the generator refuses it or writes them as data: no code of the design's in
// a TypeScript file, no file that does not parse, no new script in package.json, nothing in a shell block of the README.
// Every string value and object key of the designs in the repository is replaced, one at a time, by hostile text, and every
// optional string field a design leaves out is added with it (from design.schema.json). By default each place in the format is
// tried once, in the first design that has it, with the payloads that cover each context; `HOSTILE_ALL=1` tries every design,
// every occurrence and every payload (run it after adding an emitter: it takes many minutes).
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { chatCaseTargetFile } from '../src/emit-app.js'
import { chatApprovalFiles } from '../src/emit-tools.js'
import { generateProject, type CaseFile, type GeneratedFile } from '../src/index.js'
import { buildModel } from '../src/model.js'
import { str } from '../src/text.js'
import { REPO } from './support.js'
import { kitchenSinkDesign, listOnlyDesign, type Design } from './designs.js'

const ALL = process.env.HOSTILE_ALL === '1'
const MARK = 'zzzpwn'
const HIT = `globalThis.${MARK}()`
/** One way out of each context a string can be written into. */
const EVERY_PAYLOAD = [
  `'));${HIT};(('`,
  `");${HIT};(("`,
  `\`);${HIT};((\``,
  `\`+(${HIT},"")+\``,
  `\${${HIT}}`,
  `\n${HIT}\n`,
  `*/${HIT}/*`,
  `\u2028${HIT}\u2028`,
  `\\'));${HIT};//`,
  `\`\`\`\n${HIT}\n\`\`\``,
  `x'y"z\`w\\`,
]
/** Quote, template and placeholder, line break with comment end, backslash. */
const PAYLOADS = ALL ? EVERY_PAYLOAD : [EVERY_PAYLOAD[0]!, EVERY_PAYLOAD[3]!, EVERY_PAYLOAD[5]!, EVERY_PAYLOAD[6]!, EVERY_PAYLOAD[8]!]

interface Found {
  design: string
  where: string
  payload: string
  what: string
}

function designFiles(): { name: string; design: Design; cases: CaseFile[] }[] {
  const found: { name: string; design: Design; cases: CaseFile[] }[] = []
  const roots = ['packages/app-generator/examples', 'packages/app-generator/test/fixtures', 'packages/aielia/design', 'packages/doc-triage-reference/design']
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      if (e.isDirectory()) walk(path)
      else if (e.name.endsWith('.app.json')) {
        const design = JSON.parse(readFileSync(path, 'utf8'))
        const cases: CaseFile[] = []
        if (design.cases) {
          const here = dirname(path)
          const folder = [...(basename(here) === 'design' ? [dirname(here)] : []), here].map((b) => join(b, design.cases)).find((f) => existsSync(f))
          if (folder) for (const name of readdirSync(folder).filter((n) => n.endsWith('.json')).sort()) cases.push({ name, text: readFileSync(join(folder, name), 'utf8') })
        }
        found.push({ name: e.name, design, cases })
      }
    }
  }
  for (const root of roots) walk(join(REPO, root))
  found.push({ name: 'kitchen-sink', design: kitchenSinkDesign(), cases: [] }, { name: 'list-only', design: listOnlyDesign(), cases: [] })
  return found
}

type Path = (string | number)[]

/** Every string value, and every object key, with where it is. */
function places(value: unknown, path: Path = [], out: { path: Path; key: boolean }[] = []): { path: Path; key: boolean }[] {
  if (typeof value === 'string') out.push({ path, key: false })
  else if (Array.isArray(value)) value.forEach((v, i) => places(v, [...path, i], out))
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      out.push({ path: [...path, k], key: true })
      places(v, [...path, k], out)
    }
  return out
}

const at = (value: unknown, path: Path): string => path.reduce((v: any, step) => v[step], value) as unknown as string

/** The design with the text at `path` (or the name of its last key) changed by `change`. */
function mutated(design: unknown, path: Path, key: boolean, change: (text: string) => string): unknown {
  const copy = structuredClone(design) as any
  let at = copy
  for (const step of path.slice(0, -1)) at = at[step]
  const last = path[path.length - 1]!
  if (!key) at[last] = change(at[last])
  else {
    // a renamed thing is renamed wherever the design names it, so the change is not refused only as a dangling name
    const from = String(last)
    const to = change(from)
    at[to] = at[last]
    delete at[last]
    const rename = (v: any): any =>
      typeof v === 'string' ? (v === from ? to : v) : Array.isArray(v) ? v.map(rename) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k === from ? to : k, rename(x)])) : v
    return rename(copy)
  }
  return copy
}

const SCHEMA = JSON.parse(readFileSync(join(REPO, 'spec/design.schema.json'), 'utf8'))
const deref = (s: any): any => {
  while (s?.$ref) s = s.$ref.slice(2).split('/').reduce((a: any, k: string) => a[k], SCHEMA)
  return s
}
const branches = (s: any): any[] => {
  s = deref(s)
  if (!s) return []
  const many = s.anyOf ?? s.oneOf ?? s.allOf
  return many ? many.flatMap(branches) : [s]
}

/** A value of this schema holding `text` in every string it can, or undefined where none can be made. */
function filled(schema: any, text: string, depth = 0): unknown {
  for (const s of branches(schema)) {
    if (s.const !== undefined || s.enum) continue
    if (s.type === 'string') return text
    if (depth > 4) continue
    if (s.type === 'array') {
      const item = filled(s.items, text, depth + 1)
      if (item !== undefined) return [item]
    }
    if (s.type === 'object') {
      if (s.properties) {
        const out = Object.fromEntries(Object.entries(s.properties).flatMap(([k, v]) => {
          const value = filled(v, text, depth + 1) ?? branches(v)[0]?.enum?.[0] ?? branches(v)[0]?.const
          return value === undefined || (!s.required?.includes(k) && depth > 1) ? [] : [[k, value]]
        }))
        if (Object.keys(out).length) return out
      } else if (s.additionalProperties && typeof s.additionalProperties === 'object') {
        const value = filled(s.additionalProperties, text, depth + 1)
        if (value !== undefined) return { extra: value }
      }
    }
  }
  return undefined
}

/** Every optional string-holding field the design leaves out, as a design that has it. */
function additions(design: unknown, text: string): { shape: string; design: unknown }[] {
  const out: { shape: string; design: unknown }[] = []
  const walk = (schema: any, value: any, path: Path): void => {
    if (!value || typeof value !== 'object' || path.includes('flow')) return
    for (const s of branches(schema)) {
      if (Array.isArray(value)) value.forEach((v, i) => walk(s.items, v, [...path, i]))
      else if (s.properties) {
        for (const [k, sub] of Object.entries(s.properties)) {
          if (k in value) walk(sub, value[k], [...path, k])
          else {
            const made = filled(sub, text)
            if (made === undefined) continue
            const copy = structuredClone(design) as any
            path.reduce((v: any, step) => v[step], copy)[k] = made
            out.push({ shape: [...path, k].map((p) => (typeof p === 'number' ? '#' : p)).join('.'), design: copy })
          }
        }
      } else if (s.additionalProperties && typeof s.additionalProperties === 'object') for (const [k, v] of Object.entries(value)) walk(s.additionalProperties, v, [...path, k])
    }
  }
  walk(SCHEMA, design, [])
  return out
}

const caseTargetOf = (design: any): string => chatCaseTargetFile(buildModel(design), '// h')

/** What is wrong with the files, if anything: only files that hold the payload's mark are looked at. */
function faults(files: GeneratedFile[], baseScripts: string): string[] {
  const out: string[] = []
  for (const f of files) {
    if (!f.content.toLowerCase().includes(MARK)) continue
    if (/\.tsx?$/.test(f.path)) {
      const source = ts.createSourceFile(f.path, f.content, ts.ScriptTarget.ES2022, true)
      const errors = (source as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics
      if (errors.length) out.push(`${f.path}: does not parse (${ts.flattenDiagnosticMessageText(errors[0]!.messageText, ' ')})`)
      const visit = (node: ts.Node): void => {
        if (ts.isPropertyAccessExpression(node) && node.name.text.toLowerCase() === MARK && node.expression.getText(source).toLowerCase() === 'globalthis') {
          out.push(`${f.path}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: the design's text is code`)
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    } else if (/(^|\/)(package|[^/]*\.app)\.json$/.test(f.path) || f.path.startsWith('cases/')) {
      const parsed = JSON.parse(f.content)
      if (f.path === 'package.json' && JSON.stringify(parsed.scripts) !== baseScripts) out.push('package.json: the scripts changed')
    } else if (f.path.endsWith('.md')) {
      let fenced = false
      for (const line of f.content.split('\n')) {
        if (line.startsWith('```')) fenced = !fenced
        else if (fenced && line.toLowerCase().includes(MARK)) out.push(`${f.path}: the design's text is inside a command block: ${line.slice(0, 120)}`)
        else if (!fenced && line.trim().toLowerCase().startsWith('globalthis.')) out.push(`${f.path}: the design's text starts a line of its own`)
      }
    }
  }
  return out
}

function run(design: unknown, cases: CaseFile[]): GeneratedFile[] | undefined {
  try {
    return generateProject(design, { cases, target: 'both' })
  } catch (e) {
    // refused: fine. Anything that is not a refusal would be a different fault, and is still nothing written
    void e
    return undefined
  }
}

describe('hostile strings in a design', () => {
  const found: Found[] = []
  let accepted = 0
  const tried = new Set<string>()
  const triedAdditions = new Set<string>()
  for (const { name, design, cases } of designFiles()) {
    it(`${name} is refused or written as data`, () => {
      const base = run(design, cases)
      expect(base, 'the unchanged design generates').toBeDefined()
      const scripts = JSON.stringify(JSON.parse(base!.find((f) => f.path === 'package.json')!.content).scripts)
      const here: Found[] = []
      for (const { path, key } of places(design)) {
        const shape = `${key}:${path.map((p) => (typeof p === 'number' ? '#' : p)).join('.')}`
        if (!ALL && tried.has(shape)) continue
        tried.add(shape)
        for (const payload of PAYLOADS) {
          // in place of the text, and after it: some places need the text to keep its shape (a path, a placeholder)
          for (const change of [() => payload, (t: string) => t + payload, (t: string) => t.replace('{', `${payload}{`)]) {
            if (!key && change(at(design, path)) === at(design, path)) continue
            const files = run(mutated(design, path, key, change), cases)
            if (!files) continue
            accepted++
            for (const what of faults(files, scripts)) here.push({ design: name, where: `${key ? 'key ' : ''}${path.join('.')}`, payload, what })
          }
        }
      }
      // the places this design is the first to offer
      const fresh = new Set(additions(design, 'x').map((c) => c.shape).filter((shape) => ALL || !triedAdditions.has(shape)))
      for (const shape of fresh) triedAdditions.add(shape)
      for (const payload of PAYLOADS) {
        for (const change of additions(design, payload)) {
          if (!fresh.has(change.shape)) continue
          const files = run(change.design, cases)
          if (!files) continue
          accepted++
          for (const what of faults(files, scripts)) here.push({ design: name, where: `added ${change.shape}`, payload, what })
        }
      }
      found.push(...here)
      const distinct = new Map(here.map((f) => [`${f.where.replace(/\.\d+(?=\.|$)/g, '.#')} -> ${f.what.replace(/:\d+:/, ':').replace(/\(.*\)$/, '')}`, f]))
      expect([...distinct.keys()]).toEqual([])
    }, 600_000)
  }
  afterAll(() => {
    if (process.env.HOSTILE_REPORT) writeFileSync(process.env.HOSTILE_REPORT, JSON.stringify(found, null, 1))
  })
  it('tried something', () => expect(accepted).toBeGreaterThan(500))
})

// The schema now refuses these two, so the emitters are asked directly: they must write data whatever reaches them.
describe('the emitters that once wrote design text as code', () => {
  const design = (name: string): any => designFiles().find((d) => d.name === name)!.design
  const code = `x'));${HIT};((\'\`+(${HIT},"")+\``
  const parsed = (files: GeneratedFile[]): string[] => faults(files, '')

  it('to_folder in the test of a held move', () => {
    const d = structuredClone(design('ticket-desk.app.json'))
    d.decisions.closeTicket.to_folder = code
    expect(parsed(chatApprovalFiles(d, '// h'))).toEqual([])
  })

  it('texts.id_prefix in the case target', () => {
    const d = structuredClone(design('meeting-minutes.app.json'))
    d.texts.id_prefix = code
    const content = caseTargetOf(d)
    expect(parsed([{ path: 'src/case-target.ts', content }])).toEqual([])
    expect(content).toContain(`?? ${str(code)} + ++made`)
  })
})
