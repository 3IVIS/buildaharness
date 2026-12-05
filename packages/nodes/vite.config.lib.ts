import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'
import { resolve } from 'path'

export default defineConfig({
  plugins: [
    dts({
      include: ['src'],
      exclude: ['src/**/*.test.ts'],
      // the source aliases below would otherwise move the declaration root up to packages/
      entryRoot: resolve(__dirname, 'src'),
      tsconfigPath: resolve(__dirname, 'tsconfig.json'),
      // leave the package names in the declarations: a path to ../../runtime/src does not exist where the package is installed
      aliasesExclude: [/^@buildaharness\//],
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
      entry: { index: resolve(__dirname, 'src/index.ts'), testkit: resolve(__dirname, 'src/testkit.ts') },
      formats: ['es'],
    },
    rollupOptions: {
      external: [/^@buildaharness\//, 'zod', 'zod-to-json-schema'],
    },
    minify: false,
    sourcemap: true,
  },
})
