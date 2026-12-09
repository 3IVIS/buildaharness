import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // The Postgres tests of two files share one database (one empties the tables, the other replays golden rows): run files one at a time.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@buildaharness/runtime': resolve(__dirname, '../runtime/src/index.ts'),
      '@buildaharness/harness': resolve(__dirname, '../harness/src/index.ts'),
    },
  },
})
