import * as esbuild from 'esbuild-wasm/esm/browser.js'
import { generateProject } from '@bah/generator-browser'

const t = (label: string, t0: number, out: Record<string, number>) => { out[label] = Math.round(performance.now() - t0) }
async function main() {
  const times: Record<string, number> = {}
  const [design, catalogue, cases] = await Promise.all(['design.json', 'parts.json', 'cases.json'].map((f) => fetch(f).then((r) => r.json())))
  let t0 = performance.now()
  const files = generateProject(design, { catalogue, cases, target: 'browser' })
  t('generate', t0, times)
  const map = new Map(files.map((f) => [f.path, f.content]))

  t0 = performance.now()
  await esbuild.initialize({ wasmURL: 'esbuild.wasm', worker: true })
  t('esbuild-wasm initialise', t0, times)

  const vendor: Record<string, string> = { '@buildaharness/runtime': 'runtime.js', '@buildaharness/runtime/browser': 'browser.js', '@buildaharness/runtime/testkit': 'testkit.js', zod: 'zod.js' }
  const origin = location.origin
  const plugin: esbuild.Plugin = {
    name: 'memory',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === 'entry-point' && a.path.startsWith('mem:')) return { path: a.path, namespace: 'mem' }
        if (vendor[a.path]) return { path: `${origin}/vendor/${vendor[a.path]}`, external: true }
        if (a.path.startsWith('.')) {
          const base = a.importer === '<stdin>' || !a.importer ? '' : a.importer.replace(/^mem:/, '').split('/').slice(0, -1).join('/')
          const parts = (base ? `${base}/${a.path}` : a.path).split('/')
          const out: string[] = []
          for (const p of parts) { if (p === '.' || p === '') continue; if (p === '..') out.pop(); else out.push(p) }
          let path = out.join('/').replace(/\.js$/, '.ts')
          if (!map.has(path) && map.has(`${path}/index.ts`)) path = `${path}/index.ts`
          if (!map.has(path)) return { errors: [{ text: `not generated: ${path}` }] }
          return { path: `mem:${path}`, namespace: 'mem' }
        }
        return { errors: [{ text: `unresolved ${a.path}` }] }
      })
      b.onLoad({ filter: /.*/, namespace: 'mem' }, (a) => ({ contents: map.get(a.path.replace(/^mem:/, ''))!, loader: 'ts', resolveDir: '/' }))
    },
  }
  t0 = performance.now()
  const built = await esbuild.build({ entryPoints: ['mem:src/browser-cases.ts'], bundle: true, format: 'esm', write: false, plugins: [plugin], platform: 'browser', target: 'es2022', logLevel: 'silent' })
  t('bundle', t0, times)
  const code = built.outputFiles[0]!.text
  t0 = performance.now()
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const mod = await import(/* @vite-ignore */ url)
  const results = await mod.runCases(cases)
  t('import and run cases', t0, times)
  ;(window as unknown as { __done: unknown }).__done = { times, bundleBytes: code.length, files: files.length, passed: results.filter((r: { ok: boolean }) => r.ok).length, total: results.length, failures: results.filter((r: { ok: boolean }) => !r.ok) }
}
main().catch((e) => { (window as unknown as { __done: unknown }).__done = { error: String(e?.message ?? e), stack: String(e?.stack ?? '').slice(0, 800) } })
