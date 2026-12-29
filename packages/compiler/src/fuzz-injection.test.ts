// @vitest-environment node
// No value in a flow may become code. Every setting of flows that together hold every node type is given every JSON
// shape and a set of texts that try to leave a string, comment, docstring or template; whatever still compiles must
// parse, with the marker nowhere but inside literals and comments. This is run twice: with the codegen guard, and with
// the guard switched off, so that the compilers are shown to hold on their own.
import { describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'
import { generateCode, RUNTIMES } from './compile'
import { fuzzCatalogue, fuzzFlows, FUZZ_SETTINGS } from './fuzz-flows'

const guard = vi.hoisted(() => ({ on: true }))
vi.mock('./codegen-guard.js', async (original) => {
  const real = await original<typeof import('./codegen-guard')>()
  return { ...real, prepareForCodegen: (spec: any) => (guard.on ? real.prepareForCodegen(spec) : structuredClone(spec)) }
})

const M = 'ZZPWN'
const TEXTS = [
  `x\n${M}()\n#`, `x"""\n${M}()\n"""`, `x""";${M}();"""`, `x'+${M}()+'`, `x"+${M}()+"`, `x}{${M}()}{`, `{${M}()}`,
  `x\`+${M}()+\``, `x\${${M}()}`, `x*/${M}()/*`, `x); ${M}(); (`, `x\r${M}()`, `x\u2028${M}()`, `x\x0c${M}()`,
  `x\x0b${M}()`, `x\x1c${M}()`, `x\x85${M}()`, `x\\`, `x\\\\'+${M}()#`, `$.state.a) or ${M}() or (1`,
  `$.state.a == 'x\x0c${M}()'`, `${M}()`, `x.${M}`, `x[${M}]`, `x\\N{${M}}`, `#${M}\n${M}()`,
]
const SHAPES = (text: string): unknown[] => [[text], [[text]], { [text]: text }, { a: text }, [{ a: text }], { [text]: { type: 'string' } }]
const PLAIN: unknown[] = [null, true, 0, -1.5, 1e300, [], {}, '']
// by default every fourth case of a shorter list of texts, so that the suite stays quick; FUZZ_FULL=1 runs them all
const FULL = !!process.env['FUZZ_FULL']
const SOME = FULL ? TEXTS : [0, 1, 3, 4, 7, 8, 9, 13, 20].map((i) => TEXTS[i]!)
const STRIDE = FULL ? 1 : 4

type Path = (string | number)[]
function paths(value: unknown, at: Path = [], out: Path[] = []): Path[] {
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const path = [...at, Array.isArray(value) ? Number(k) : k]
      out.push(path)
      paths(v, path, out)
    }
  }
  return out
}
const at = (value: any, path: Path) => path.reduce((v, k) => v[k], value)

/** Where a setting sits, so that it is tried once for each kind of node and not once for each node. */
const kind = (flow: any, path: Path) => path.map((k, i) => (typeof k === 'number' ? (at(flow, path.slice(0, i + 1))?.type ?? '#') : k)).join('.')

function* mutants(): Generator<{ where: string; spec: unknown }> {
  const tried = new Set<string>()
  const first = (signature: string) => !tried.has(signature) && !!tried.add(signature)
  for (const [name, flow] of Object.entries(fuzzFlows)) {
    // CrewAI and the harness write the same setting differently, so those flows are tried on their own
    const family = name === 'hybrid' || name === 'harness' || name === 'plain' ? name : ''
    const copy = (path: Path, change: (parent: any, key: any) => void) => {
      const spec = structuredClone(flow) as any
      change(at(spec, path.slice(0, -1)), path.at(-1))
      return spec
    }
    const set = (path: Path, value: unknown) => ({ where: `${name}:${path.join('.')} = ${JSON.stringify(value)}`, spec: copy(path, (p, k) => (p[k] = value)) })
    for (const path of paths(flow)) {
      if (!first(`${family}:${kind(flow, path)}`)) continue
      for (const text of SOME) yield set(path, text)
      for (const shape of [...SHAPES(TEXTS[1]!), ...SHAPES(TEXTS[0]!).slice(0, FULL ? 4 : 1), ...PLAIN]) yield set(path, shape)
      // the key itself
      if (typeof path.at(-1) === 'string') {
        for (const text of SOME) {
          yield { where: `${name}:key ${path.join('.')} -> ${JSON.stringify(text)}`, spec: copy(path, (p, k) => { p[text] = p[k]; delete p[k] }) }
        }
      }
    }
    // settings the flows do not write, added to every object
    for (const path of [[] as Path, ...paths(flow)]) {
      const target = at(flow, path)
      if (!target || typeof target !== 'object' || Array.isArray(target) || !first(`+${family}:${kind(flow, path)}`)) continue
      for (const key of FUZZ_SETTINGS) {
        if (key in target) continue
        for (const value of FULL ? [TEXTS[0], TEXTS[1], TEXTS[3], TEXTS[5], [TEXTS[1]], { a: TEXTS[1] }] : [TEXTS[1]]) {
          const spec = structuredClone(flow) as any
          at(spec, path)[key] = value
          yield { where: `${name}:${path.join('.')} + ${key} = ${JSON.stringify(value)}`, spec }
        }
      }
    }
  }
}

const PYTHON_CHECK = `
import ast, json, sys, warnings
warnings.simplefilter('ignore')
def check(code):
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError) as error:
        return 'does not parse: ' + str(error)
    for node in ast.walk(tree):
        for field in ('id', 'attr', 'name', 'arg', 'module', 'asname'):
            if getattr(node, field, None) == '${M}':
                return 'the marker is code at line %s' % getattr(node, 'lineno', '?')
    return None
print(json.dumps([check(code) for code in json.load(sys.stdin)]))
`

function checkJavaScript(code: string): string | null {
  const source = ts.createSourceFile('a.ts', code, ts.ScriptTarget.Latest, true)
  if ((source as any).parseDiagnostics.length) return 'does not parse'
  let found: string | null = null
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === M) found = 'the marker is code'
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function run(runtime: string): string[] {
  const bad: string[] = []
  const seen = new Set<string>()
  let pending: { where: string; code: string }[] = []
  const flush = () => {
    if (!pending.length) return
    const verdicts: (string | null)[] = runtime === 'mastra'
      ? pending.map((p) => checkJavaScript(p.code))
      : JSON.parse(execFileSync('python3', ['-I', '-c', PYTHON_CHECK], { input: JSON.stringify(pending.map((p) => p.code)), maxBuffer: 1 << 30, encoding: 'utf8' }))
    verdicts.forEach((v, i) => v && bad.push(`${pending[i]!.where}: ${v}`))
    pending = []
  }
  let n = 0
  for (const { where, spec } of mutants()) {
    if (bad.length > 20) break
    if (n++ % STRIDE) continue
    let code: string
    try {
      code = generateCode(spec, runtime, {}, fuzzCatalogue).code
    } catch {
      continue // refused
    }
    if (!code.includes(M) || seen.has(code)) continue
    seen.add(code)
    pending.push({ where, code })
    if (pending.length >= 200) flush()
  }
  flush()
  return bad
}

describe.each([['with the codegen guard', true], ['with the codegen guard switched off', false]] as const)('nothing from a flow becomes code, %s', (_label, on) => {
  it.each(RUNTIMES)('%s', (runtime) => {
    guard.on = on
    expect(run(runtime)).toEqual([])
  }, 1_800_000)
})

describe('the fuzzed flows', () => {
  it.each(Object.keys(fuzzFlows))('%s compiles to every target that can carry it', (name) => {
    guard.on = true
    const compiled = RUNTIMES.filter((runtime) => {
      try {
        generateCode(structuredClone(fuzzFlows[name]), runtime, {}, fuzzCatalogue)
        return true
      } catch (error) {
        if (process.env['FUZZ_DEBUG']) console.info(name, runtime, (error as Error).message)
        return false
      }
    })
    expect(compiled.length).toBeGreaterThan(0)
  })
})
