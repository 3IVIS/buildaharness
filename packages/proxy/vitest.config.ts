import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  resolve: { alias: { '@buildaharness/runtime/web': resolve(__dirname, '../runtime/src/web.ts') } },
  test: {
    environment: 'node',
    globals: true,
  },
})
