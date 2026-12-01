import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'
import { builtinModules } from 'module'
import { resolve } from 'path'

export default defineConfig({
  plugins: [
    dts({
      include: ['src'],
      exclude: ['src/**/*.test.ts'],
      // the source aliases below would otherwise move the declaration root up to packages/
      entryRoot: resolve(__dirname, 'src'),
      insertTypesEntry: true,
      tsconfigPath: resolve(__dirname, 'tsconfig.json'),
    }),
  ],

  resolve: {
    alias: {
      '@buildaharness/runtime': resolve(__dirname, '../runtime/src/index.ts'),
      '@buildaharness/harness': resolve(__dirname, '../harness/src/index.ts'),
    },
  },

  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      formats: ['es'],
      fileName: 'index',
    },
    // This package runs on Node only: leave Node's own modules as imports instead of Vite's browser stubs.
    rollupOptions: {
      external: [/^@buildaharness\//, /^node:/, ...builtinModules],
    },
    minify: false,
    sourcemap: true,
  },
})
