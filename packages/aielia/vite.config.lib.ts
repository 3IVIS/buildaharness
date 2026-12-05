import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'
import { resolve } from 'path'

export default defineConfig({
  plugins: [
    dts({
      include: ['src'],
      exclude: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/*.test.mts'],
      insertTypesEntry: true,
      // tsconfig.json reads one runtime subpath from source: keep the declaration root at src/ and the package name in the output.
      entryRoot: resolve(__dirname, 'src'),
      pathsToAliases: false,
      tsconfigPath: resolve(__dirname, 'tsconfig.json'),
    }),
  ],

  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        // Not src/cli.ts directly — see bin.ts's own header comment for why the packaged
        // entry has to be a separate, never-imported-elsewhere file.
        cli: resolve(__dirname, 'src/bin.ts'),
        // Phase 0 feasibility spike (the internal plan) —
        // temporary entry, removed along with src/tui-spike.tsx once Phase 5 confirms Ink
        // works over a real live terminal.
        spike: resolve(__dirname, 'src/tui-spike.tsx'),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: ['@buildaharness/app-node', '@buildaharness/harness', '@buildaharness/runtime', '@buildaharness/runtime/tool-args', '@buildaharness/runtime/web', 'ink', 'nodemailer', 'react', 'react/jsx-runtime', 'node:readline', 'node:process', 'node:fs', 'node:fs/promises', 'node:os', 'node:path', 'node:child_process', 'node:url', 'node:dns/promises', 'node:crypto', 'node:net', 'node:stream', 'node:util', 'node:module', 'node:stream/promises'],
    },
    minify: false,
    sourcemap: true,
  },
})
