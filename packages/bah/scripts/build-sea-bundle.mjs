#!/usr/bin/env node
/**
 * Builds the standalone `bah` binary (a Node Single Executable Application) for the CURRENT platform. SEA has no cross-compile story, so
 * CI runs this once per OS and architecture. Same steps as packages/aielia/scripts/build-sea-bundle.mjs, plus two things `bah` needs
 * that Aielia does not:
 *   - esbuild's native binary, embedded and unpacked once (esbuild reads ESBUILD_BINARY_PATH), because `bah` bundles generated apps;
 *   - the libraries those generated apps import (@buildaharness/runtime, app-node, zod and what they need), staged as a minimal
 *     node_modules, zipped and embedded, because a single binary has no node_modules to find them in.
 *
 * Output under packages/bah/sea-build/ (not committed):
 *   app.mjs (the CLI, ESM)  bootstrap.cjs (the SEA main)  libraries.zip  esbuild  sea-prep.blob  bah-<platform>-<arch>[.exe] and .sha256
 *
 * Usage: node scripts/build-sea-bundle.mjs [--out-dir <dir>]
 */
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const outFlag = process.argv.indexOf('--out-dir')
const outDir = resolve(outFlag !== -1 ? process.argv[outFlag + 1] : join(pkgDir, 'sea-build'))
const version = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version

/** `bah-<platform>-<arch>[.exe]`, e.g. bah-darwin-arm64. */
export function binaryName(platform = process.platform, arch = process.arch) {
  return `bah-${platform}-${arch}${platform === 'win32' ? '.exe' : ''}`
}

/** The libraries a generated app imports at run time: the closure of these packages' own dependencies. */
export const LIBRARY_ROOTS = ['@buildaharness/runtime', '@buildaharness/app-node', 'zod']

/** The folder of a package, found from the folder that needs it (follows symlinks, so a workspace package resolves to its source folder). */
function packageDir(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
    if (dirname(dir) === dir) throw new Error(`the package ${name} was not found from ${from}`)
  }
}

/** What of a package is needed to import it: everything except nested node_modules, sources, tests and maps. */
const SKIP = new Set(['node_modules', 'src', 'test', 'tests', '__tests__', 'docs', 'examples', '.git'])

function copyPackage(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(entry.name) && !(entry.name === 'src' && existsSync(join(from, 'src', 'package.json')))) continue
    if (entry.name.endsWith('.map') || entry.name.endsWith('.test.js')) continue
    cpSync(join(from, entry.name), join(to, entry.name), { recursive: true, dereference: true, filter: (p) => !p.endsWith('.map') })
  }
}

/** A minimal node_modules holding LIBRARY_ROOTS and the closure of their `dependencies`, as `{ 'zod/package.json': bytes, ... }`. */
export function stageLibraries(stageDir) {
  rmSync(stageDir, { recursive: true, force: true })
  const done = new Set()
  const visit = (name, from) => {
    const dir = packageDir(name, from)
    if (done.has(name)) return
    done.add(name)
    copyPackage(dir, join(stageDir, 'node_modules', name))
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    for (const dep of Object.keys(manifest.dependencies ?? {})) visit(dep, dir)
  }
  for (const root of LIBRARY_ROOTS) visit(root, pkgDir)
  return [...done].sort()
}

function zipFolder(folder) {
  const files = {}
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`)
      else if (entry.isFile()) files[`${prefix}${entry.name}`] = readFileSync(path)
    }
  }
  walk(folder, '')
  return zipSync(files, { level: 6 })
}

/** esbuild's own native executable for this platform (the JS API in the bundle starts it; ESBUILD_BINARY_PATH points at the unpacked copy). */
function esbuildNativeBinary() {
  const platformPackage = `@esbuild/${process.platform}-${process.arch}`
  const dir = packageDir(platformPackage, pkgDir)
  const candidate = process.platform === 'win32' ? join(dir, 'esbuild.exe') : join(dir, 'bin', 'esbuild')
  if (!existsSync(candidate)) throw new Error(`esbuild's native binary was not found at ${candidate}`)
  return candidate
}

const esmCompatBanner = [
  "import { createRequire as __createRequire } from 'node:module';",
  "import { fileURLToPath as __fileURLToPath } from 'node:url';",
  "import { dirname as __dirname_ } from 'node:path';",
  'const require = __createRequire(import.meta.url);',
  'const __filename = __fileURLToPath(import.meta.url);',
  'const __dirname = __dirname_(__filename);',
].join('\n')

async function main() {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const appBundle = join(outDir, 'app.mjs')
  const bootstrap = join(outDir, 'bootstrap.cjs')
  const common = { bundle: true, platform: 'node', target: 'node22', logLevel: 'warning' }

  await build({ ...common, entryPoints: [join(pkgDir, 'src/bin.ts')], outfile: appBundle, format: 'esm', banner: { js: esmCompatBanner } })
  await build({ ...common, entryPoints: [join(pkgDir, 'src/sea-bootstrap.ts')], outfile: bootstrap, format: 'cjs', define: { __BAH_VERSION__: JSON.stringify(version) } })

  const staged = stageLibraries(join(outDir, 'libraries'))
  const librariesZip = join(outDir, 'libraries.zip')
  writeFileSync(librariesZip, zipFolder(join(outDir, 'libraries', 'node_modules')))
  const esbuildBinary = join(outDir, 'esbuild')
  copyFileSync(esbuildNativeBinary(), esbuildBinary)

  const assets = { 'app-bundle': appBundle, 'esbuild-binary': esbuildBinary, libraries: librariesZip }
  const blob = join(outDir, 'sea-prep.blob')
  const seaConfig = join(outDir, 'sea-config.json')
  writeFileSync(seaConfig, JSON.stringify({ main: bootstrap, output: blob, disableExperimentalSEAWarning: true, assets }, null, 2))
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' })

  const binPath = join(outDir, binaryName())
  copyFileSync(process.execPath, binPath)
  if (process.platform === 'darwin') {
    try { execFileSync('codesign', ['--remove-signature', binPath], { stdio: 'inherit' }) } catch { /* not signed / codesign absent */ }
  }
  const injectArgs = [require.resolve('postject/dist/cli.js'), binPath, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2']
  if (process.platform === 'darwin') injectArgs.push('--macho-segment-name', 'NODE_SEA')
  execFileSync(process.execPath, injectArgs, { stdio: 'inherit' })
  if (process.platform !== 'win32') chmodSync(binPath, 0o755)
  if (process.platform === 'darwin') {
    try { execFileSync('codesign', ['--sign', '-', binPath], { stdio: 'inherit' }) } catch { /* ad-hoc re-sign is best-effort */ }
  }

  const digest = createHash('sha256').update(readFileSync(binPath)).digest('hex')
  writeFileSync(`${binPath}.sha256`, `${digest}  ${binaryName()}\n`)
  console.log(`libraries: ${staged.join(', ')}`)
  console.log(`built ${binPath} (${(statSync(binPath).size / 1048576).toFixed(0)} MB)\nsha256 ${digest}`)
}

if (existsSync(join(pkgDir, 'src/bin.ts'))) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
