// Builds dist/index.js and dist/cli.js with `@buildaharness/compiler` and `@buildaharness/nodes` (both private) inlined, so the
// package installs without them. `@buildaharness/runtime`, `@buildaharness/app-node`, `@buildaharness/flow-spec`, `zod` and `esbuild`
// stay real dependencies and are imported at run time. The part catalogue (`parts.json` of nodes) is inlined too: src/catalogue.ts
// reads it with a run-time file lookup that cannot work after install, so this build swaps that one module for a JSON import.
// Declarations come from tsc (`tsconfig.build.json`, declarations only); this script writes the JavaScript.
import { build } from 'esbuild'
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = [...Object.keys(pkg.dependencies ?? {}).flatMap((d) => [d, `${d}/*`])]

const catalogueFromJson = {
  name: 'catalogue-from-json',
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/]catalogue\.ts$/ }, () => ({
      loader: 'ts',
      contents: `import parts from '@buildaharness/nodes/parts.json'\nimport type { PartCatalogue } from '@buildaharness/flow-spec/design'\nexport function loadPartCatalogue(): PartCatalogue { return parts as unknown as PartCatalogue }\n`,
      resolveDir: root,
    }))
  },
}

for (const f of ['index.js', 'cli.js']) rmSync(join(root, 'dist', f), { force: true })
// chunk names carry a hash, so every build with a change adds files: clear the old ones or a local pack ships them all
rmSync(join(root, 'dist', 'chunks'), { recursive: true, force: true })
rmSync(join(root, 'dist', 'lib', 'steps-lib.js'), { force: true })

const result = await build({
  metafile: true,
  entryPoints: { index: join(root, 'src/index.ts'), cli: join(root, 'src/cli.ts') },
  outdir: join(root, 'dist'),
  bundle: true,
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external,
  plugins: [catalogueFromJson],
  logLevel: 'info',
})
chmodSync(join(root, 'dist', 'cli.js'), 0o755)

// The steps source adds `app` to the ports of `@buildaharness/nodes` (a `declare module` that tsc copies into dist/lib/steps-lib.d.ts). A
// consumer has no such package and the declaration is for typing the steps' own source, so it is cut from the published declaration.
{
  const file = join(root, 'dist', 'lib', 'steps-lib.d.ts')
  const text = readFileSync(file, 'utf8')
  const cut = text.replace(/declare module '@buildaharness\/nodes' \{[\s\S]*?\n\}\n/, '')
  if (cut === text) throw new Error("dist/lib/steps-lib.d.ts has no `declare module '@buildaharness/nodes'` block to remove: update scripts/bundle.mjs")
  writeFileSync(file, cut)
}

// What the built files import at run time must be declared dependencies; a private package here means the inlining failed.
const declared = new Set(Object.keys(pkg.dependencies ?? {}))
const stray = new Set()
for (const out of Object.values(result.metafile.outputs)) {
  for (const i of out.imports) {
    if (!i.external) continue
    const name = i.path.startsWith('node:') ? undefined : i.path.split('/').slice(0, i.path.startsWith('@') ? 2 : 1).join('/')
    if (name && !declared.has(name) && !/^[a-z]+$/.test(name)) stray.add(i.path)
    else if (name && !declared.has(name) && !['fs', 'path', 'os', 'url', 'util', 'module', 'crypto', 'child_process', 'net', 'stream', 'events', 'assert', 'buffer', 'http', 'https', 'zlib', 'readline', 'tty', 'worker_threads', 'process', 'perf_hooks', 'string_decoder', 'querystring', 'v8', 'vm', 'dns', 'constants'].includes(name)) stray.add(i.path)
  }
}
if (stray.size) { console.error(`dist imports packages that are not dependencies: ${[...stray].join(', ')}`); process.exit(1) }
