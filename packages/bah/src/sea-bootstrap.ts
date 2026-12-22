// The entry of the standalone `bah` binary (a Node single executable application). Node runs a SEA's main as CommonJS, so this is a small
// CJS shell: it unpacks the embedded ESM app, esbuild's native binary and the libraries once per version, points the bundler at them,
// and imports the app. (Same shape as packages/aielia/src/bin-sea-bootstrap.ts.)
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { extractAssetOnce, extractLibrariesOnce, seaCacheDir } from './sea-cache.js'

declare const __BAH_VERSION__: string

async function bootstrap(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sea = require('node:sea') as { isSea(): boolean; getRawAsset(key: string): ArrayBuffer }
  if (!sea.isSea()) throw new Error('sea-bootstrap must only run inside a Node single executable application.')
  const dir = seaCacheDir(__BAH_VERSION__)
  const app = extractAssetOnce(dir, 'app.mjs', () => sea.getRawAsset('app-bundle'))
  const esbuildBinary = extractAssetOnce(dir, process.platform === 'win32' ? 'esbuild.exe' : 'esbuild', () => sea.getRawAsset('esbuild-binary'), 0o755)
  const libraries = extractLibrariesOnce(dir, () => sea.getRawAsset('libraries'))
  process.env.ESBUILD_BINARY_PATH = esbuildBinary
  process.env.BAH_LIBRARIES = libraries
  process.env.BAH_STANDALONE = join(dir)
  await import(pathToFileURL(app).href)
}

bootstrap().catch((err: unknown) => {
  process.stderr.write(`bah: failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
  process.exit(1)
})
