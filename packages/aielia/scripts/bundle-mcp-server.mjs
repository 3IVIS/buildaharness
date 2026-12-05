/**
 * Bundles src/file-tools-mcp-server.mjs into one self-contained file (the shared runtime code and zod are inlined), so an
 * installed package does not resolve `@buildaharness/runtime` at the server's startup. Same options as the SEA build's server step.
 */
import { build } from 'esbuild'

export async function bundleMcpServer(entry, outfile) {
  await build({
    bundle: true,
    platform: 'node',
    target: 'node22',
    logLevel: 'warning',
    entryPoints: [entry],
    outfile,
    format: 'esm',
    // Not the ESM compat banner: the server declares its own top-level `__dirname`, which would collide.
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  })
}
