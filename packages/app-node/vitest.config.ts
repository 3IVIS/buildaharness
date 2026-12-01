import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // no parts yet; remove once the first test lands
    passWithNoTests: true,
  },
  resolve: {
    alias: {
      '@buildaharness/runtime': resolve(__dirname, '../runtime/src/index.ts'),
      '@buildaharness/harness': resolve(__dirname, '../harness/src/index.ts'),
    },
  },
})
