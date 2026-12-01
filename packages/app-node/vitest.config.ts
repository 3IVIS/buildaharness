import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
  },
  resolve: {
    alias: {
      '@buildaharness/runtime': resolve(__dirname, '../runtime/src/index.ts'),
      '@buildaharness/harness': resolve(__dirname, '../harness/src/index.ts'),
      '@buildaharness/app-node': resolve(__dirname, 'src/index.ts'),
    },
  },
})
