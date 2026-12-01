import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'
import { builtinModules } from 'module'
import { resolve } from 'path'

export default defineConfig({
  plugins: [
    dts({
      include: ['src'],
      exclude: ['src/**/*.test.ts'],
      // tsconfig.json reads runtime from source, which would otherwise move the declaration root up to packages/
      entryRoot: resolve(__dirname, 'src'),
      // keep package names in the output declarations
      pathsToAliases: false,
      insertTypesEntry: true,
      tsconfigPath: resolve(__dirname, 'tsconfig.json'),
    }),
  ],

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
