#!/usr/bin/env node
// The libraries a generated app imports, pre-bundled for the page (public/vendor) and the esbuild-wasm binary (public/esbuild.wasm).
// The Studio compiles an edited design in the tab: esbuild-wasm bundles the generated app and leaves these four modules external, so
// they are fetched once from here and shared by every compile (docs/platform/in-browser-compile-spike.md). Run before `vite build`.
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'public/vendor')

if (!existsSync(join(ROOT, 'packages/runtime/dist/index.js'))) {
  console.log('vendor: the runtime is not built; nothing written (the Studio will say it cannot compile an edited design).')
  process.exit(0)
}
await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
const entries = {
  runtime: "export * from '@buildaharness/runtime'",
  browser: "export * from '@buildaharness/runtime/browser'",
  testkit: "export * from '@buildaharness/runtime/testkit'",
  zod: "export * from 'zod'",
}
// one build with shared chunks, so the runtime's own state is a single copy across the four modules
const tmp = join(OUT, '_src')
await mkdir(tmp, { recursive: true })
const entryPoints = {}
for (const [name, source] of Object.entries(entries)) {
  await writeFile(join(tmp, `${name}.js`), `${source}\n`)
  entryPoints[name] = join(tmp, `${name}.js`)
}
await build({ entryPoints, outdir: OUT, bundle: true, splitting: true, format: 'esm', platform: 'browser', minify: true, nodePaths: [join(ROOT, 'node_modules')], logLevel: 'warning' })
await rm(tmp, { recursive: true, force: true })
await copyFile(join(ROOT, 'node_modules/esbuild-wasm/esbuild.wasm'), join(ROOT, 'public/esbuild.wasm'))
console.log('vendor: wrote the runtime, runtime/browser, testkit and zod bundles and esbuild.wasm to public/')
