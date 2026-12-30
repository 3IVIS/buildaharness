// `--bundle`: builds host/host.mjs from the host sources of an export with esbuild, and copies in the node service and its Python client,
// so the export runs without publishing `nodes` or `node-service` (design G4). Needs the packages the host imports to be built, so it only
// works from a checkout of buildaharness; the sources are written either way.
import { copyFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ExportError } from './errors.js'

/** The checkout this package sits in: the closest parent that holds `packages/node-service`. */
export function findCheckout(from: string = dirname(fileURLToPath(import.meta.url))): string | undefined {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'packages', 'node-service', 'package.json'))) return dir
    if (dirname(dir) === dir) return undefined
  }
}

/**
 * The steps are written for the zod of the checkout. A Mastra export installs zod 3 (Mastra asks for it), and a `node_modules` in the
 * export folder would otherwise win over `nodePaths`: the bundle carries its own copy, so it must be the checkout's.
 */
const checkoutZod = (checkout: string): Record<string, string> => ({ zod: join(checkout, 'node_modules', 'zod') })

/** Mastra: the steps module only, built from host/mastra-steps.ts; no node service is involved. */
export async function bundleMastraSteps(out: string): Promise<{ steps: string }> {
  const checkout = findCheckout()
  if (!checkout) throw new ExportError('The steps cannot be bundled:', [{ path: '--bundle', message: 'needs a checkout of buildaharness with its packages built' }])
  const { build } = await import('esbuild')
  const root = resolve(out)
  try {
    await build({ entryPoints: [join(root, 'host', 'mastra-steps.ts')], outfile: join(root, 'host', 'mastra-steps.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node20', nodePaths: [join(checkout, 'node_modules')], alias: checkoutZod(checkout), logLevel: 'silent' })
  } catch (e) {
    throw new ExportError('The steps cannot be bundled:', [{ path: 'host/mastra-steps.ts', message: e instanceof Error ? e.message : String(e) }])
  }
  return { steps: 'host/mastra-steps.mjs' }
}

export async function bundleHost(out: string): Promise<{ host: string; service: string; client: string }> {
  const checkout = findCheckout()
  const service = checkout && join(checkout, 'packages', 'node-service', 'dist', 'service.mjs')
  const client = checkout && join(checkout, 'packages', 'node-service', 'python', 'buildaharness_nodes.py')
  if (!checkout || !service || !client || !existsSync(service) || !existsSync(client)) {
    throw new ExportError('The host cannot be bundled:', [{ path: '--bundle', message: 'needs a checkout of buildaharness with the node service built (npm run build -w packages/node-service)' }])
  }
  const { build } = await import('esbuild')
  const root = resolve(out)
  try {
    await build({
      entryPoints: [join(root, 'host', 'host.ts')],
      outfile: join(root, 'host', 'host.mjs'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node20',
      nodePaths: [join(checkout, 'node_modules')],
      alias: checkoutZod(checkout),
      logLevel: 'silent',
    })
  } catch (e) {
    throw new ExportError('The host cannot be bundled:', [{ path: 'host/host.ts', message: e instanceof Error ? e.message : String(e) }])
  }
  await mkdir(join(root, 'service', 'python'), { recursive: true })
  await copyFile(service, join(root, 'service', 'service.mjs'))
  await copyFile(client, join(root, 'service', 'python', 'buildaharness_nodes.py'))
  // the client of flows compiled with harnessNodes 'service' (packages/compiler/python); nothing imports it otherwise
  const harnessClient = join(checkout, 'packages', 'compiler', 'python', 'buildaharness_harness_client.py')
  if (existsSync(harnessClient)) await copyFile(harnessClient, join(root, 'service', 'python', 'buildaharness_harness_client.py'))
  return { host: 'host/host.mjs', service: 'service/service.mjs', client: 'service/python/buildaharness_nodes.py' }
}
