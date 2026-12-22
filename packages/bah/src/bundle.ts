// Writing a generated project to a temporary folder and bundling one of its entry files with esbuild. The libraries come from this
// install (every node_modules above it), so the generated project is never installed.
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

/** Every node_modules folder above this install, so the generated code finds @buildaharness/runtime, zod and the rest as this install does. */
function librariesFrom(): string[] {
  // the standalone binary carries its own libraries (unpacked once) and has no node_modules above it
  if (process.env.BAH_LIBRARIES) return [process.env.BAH_LIBRARIES]
  const found: string[] = []
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules')
    if (existsSync(candidate)) found.push(candidate)
    if (dirname(dir) === dir) return found
  }
}

/** Bundles `entry` of the generated files to one ESM file and hands its path to `use`; the temporary folder is removed afterwards. */
export async function withBundle<T>(files: readonly { path: string; content: string }[], entry: string, then: (bundle: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'bah-'))
  try {
    for (const f of files) {
      const to = join(dir, f.path)
      await mkdir(dirname(to), { recursive: true })
      await writeFile(to, f.content)
    }
    const out = join(dir, 'bundle.mjs')
    await build({ entryPoints: [join(dir, entry)], outfile: out, bundle: true, format: 'esm', platform: 'node', target: 'node20', nodePaths: librariesFrom(), logLevel: 'silent', banner: { js: "import { createRequire as __bahRequire } from 'node:module'; const require = __bahRequire(import.meta.url);" } })
    return await then(out)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
