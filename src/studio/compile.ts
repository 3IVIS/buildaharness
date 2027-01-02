// Compile an edited design in the tab and run its cases (plan Phase 3, option B; docs/platform/in-browser-compile-spike.md): the
// generator runs in the page, esbuild-wasm bundles the generated app from memory, the four library modules stay external and come from
// the vendor bundle the Studio ships (scripts/build-vendor.mjs), and the cases run against a scripted model. No key, no network, nothing
// kept. The compiled code runs in a worker (sandbox.ts), not in the page. Refused for a design with hand-written code: that is code a
// person wrote, and it is not run in the tab until the review of that case is done.
import partsFile from '@buildaharness/nodes/parts.json'
import type { Observed } from '@buildaharness/runtime/testkit'
import type { CaseResult } from '../app-screen/run-controller'
import { runCasesInWorker } from './sandbox'

export type CompileOutcome = { ok: true; results: CaseResult[]; ms: Record<string, number>; /** Files the design leaves for a person to write; here they are stand-ins, so a case that needs them can fail for that reason. */ yours?: string[] } | { ok: false; message: string }

const VENDOR: Record<string, string> = {
  '@buildaharness/runtime': 'vendor/runtime.js',
  '@buildaharness/runtime/browser': 'vendor/browser.js',
  '@buildaharness/runtime/testkit': 'vendor/testkit.js',
  zod: 'vendor/zod.js',
}

const vendorCache = new Map<string, Promise<string>>()
/** A shipped library file (vendor/<name>), fetched once from this page's own server. */
function vendorText(name: string, base: string): Promise<string> {
  const url = new URL(`vendor/${name}`, base).href
  let text = vendorCache.get(url)
  if (!text) {
    text = fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`could not load ${name} (${r.status})`))))
    text.catch(() => vendorCache.delete(url))
    vendorCache.set(url, text)
  }
  return text
}

type Esbuild = typeof import('esbuild-wasm')
let started: Promise<Esbuild> | undefined

async function esbuild(base: string): Promise<Esbuild> {
  started ??= (async () => {
    const mod = await import('esbuild-wasm')
    await mod.initialize({ wasmURL: new URL('esbuild.wasm', base).href, worker: true })
    return mod
  })()
  return started
}

/** Why a design cannot be compiled in the page, or undefined when it can. */
export function whyNotInThePage(design: unknown): string | undefined {
  const custom = (design as { custom_actions?: Record<string, unknown> } | null)?.custom_actions
  if (custom && Object.keys(custom).length > 0) return 'This design has hand-written steps. Code a person wrote is not run in the page; use the installed runtime (bah test) for it.'
  return undefined
}

const normalise = (importer: string, path: string): string => {
  const base = importer.replace(/^mem:/, '').split('/').slice(0, -1)
  const out: string[] = []
  for (const part of [...base, ...path.split('/')]) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

export async function compileAndRunCases(design: unknown, cases: readonly { name: string; text: string }[], base: string = document.baseURI): Promise<CompileOutcome> {
  const r = await compileAndRun<CaseResult[]>(design, cases, 'runCases', base)
  return r.ok ? { ok: true, results: r.value, ms: r.ms, yours: r.yours } : r
}

/** What the app did in each scenario, without judging it: the way to record what the design does now. */
export type ObserveOutcome = { ok: true; observations: CaseObservation[]; ms: Record<string, number> } | { ok: false; message: string }
export type CaseObservation = { name: string; ok: true; observed: Observed } | { name: string; ok: false; problem: string }

export async function compileAndObserveCases(design: unknown, cases: readonly { name: string; text: string }[], base: string = document.baseURI): Promise<ObserveOutcome> {
  const r = await compileAndRun<CaseObservation[]>(design, cases, 'observeCases', base)
  return r.ok ? { ok: true, observations: r.value, ms: r.ms } : r
}

async function compileAndRun<T>(design: unknown, cases: readonly { name: string; text: string }[], entry: 'runCases' | 'observeCases', base: string): Promise<{ ok: true; value: T; ms: Record<string, number>; yours: string[] } | { ok: false; message: string }> {
  const refused = whyNotInThePage(design)
  if (refused) return { ok: false, message: refused }
  if (cases.length === 0) return { ok: false, message: 'This design came without cases, so there is nothing to run. Open it from a template or a project that has cases.' }
  const ms: Record<string, number> = {}
  const lap = <T,>(name: string, from: number, value: T): T => ((ms[name] = Math.round(performance.now() - from)), value)
  try {
    let t = performance.now()
    const [{ generateProject }, wasm] = await Promise.all([import('@buildaharness/app-generator/browser'), esbuild(base)])
    lap('start', t, 0)
    t = performance.now()
    const files = generateProject(design, { catalogue: partsFile as never, cases: [...cases], target: 'browser' })
    lap('generate', t, 0)
    const yours = files.filter((f) => f.yours).map((f) => f.path)
    const map = new Map(files.map((f) => [f.path, f.content]))
    if (!map.has('src/browser-cases.ts')) return { ok: false, message: 'This design has no cases the page can run (a chat app\'s cases are run by the installed runtime).' }
    t = performance.now()
    const built = await wasm.build({
      entryPoints: ['mem:src/browser-cases.ts'],
      bundle: true,
      format: 'esm',
      write: false,
      platform: 'browser',
      target: 'es2022',
      logLevel: 'silent',
      plugins: [
        {
          name: 'memory',
          setup(b) {
            b.onResolve({ filter: /.*/ }, (a) => {
              if (a.kind === 'entry-point' && a.path.startsWith('mem:')) return { path: a.path, namespace: 'mem' }
              const vendor = VENDOR[a.path]
              if (vendor) return { path: vendor.replace(/^vendor\//, ''), namespace: 'vendor' }
              if (a.namespace === 'vendor' && a.path.startsWith('./')) return { path: a.path.slice(2), namespace: 'vendor' }
              if (a.path.startsWith('.')) {
                let path = normalise(a.importer, a.path).replace(/\.js$/, '.ts')
                if (!map.has(path) && map.has(`${path}/index.ts`)) path = `${path}/index.ts`
                return map.has(path) ? { path: `mem:${path}`, namespace: 'mem' } : { errors: [{ text: `not generated: ${path}` }] }
              }
              return { errors: [{ text: `cannot resolve ${a.path}` }] }
            })
            // The shipped libraries are bundled in, fetched from this page's own server: the sandbox has no network and no origin, so it cannot load them itself.
            b.onLoad({ filter: /.*/, namespace: 'vendor' }, async (a) => ({ contents: await vendorText(a.path, base), loader: 'js' }))
            b.onLoad({ filter: /.*/, namespace: 'mem' }, (a) => ({ contents: map.get(a.path.replace(/^mem:/, '')) ?? '', loader: 'ts' }))
          },
        },
      ],
    })
    lap('bundle', t, 0)
    t = performance.now()
    const ran = await runCasesInWorker<T>(built.outputFiles[0]!.text, cases, undefined, entry)
    lap('run', t, 0)
    return ran.ok ? { ok: true, value: ran.value, ms, yours } : { ok: false, message: ran.message }
  } catch (e) {
    return { ok: false, message: `The design could not be compiled in this tab: ${e instanceof Error ? e.message.split('\n').slice(0, 5).join(' ') : String(e)}` }
  }
}
