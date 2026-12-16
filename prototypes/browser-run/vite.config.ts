import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// Not a workspace package. Dependencies resolve from the repository's node_modules (the workspace links).
// The one alias keeps the generated app core unmodified: its two imports of @buildaharness/app-node go to a browser shim.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: { alias: { '@buildaharness/app-node': fileURLToPath(new URL('./src/shims/app-node.ts', import.meta.url)) } },
  build: { outDir: 'dist', sourcemap: false, target: 'es2022', chunkSizeWarningLimit: 2000 },
})
