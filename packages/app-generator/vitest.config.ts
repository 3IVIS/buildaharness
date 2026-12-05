import { defineConfig } from 'vitest/config'

// No aliases: the libraries are used as a user gets them, through their built entry points.
export default defineConfig({
  test: { environment: 'node', globals: true, include: ['test/**/*.test.ts'], testTimeout: 30_000 },
})
