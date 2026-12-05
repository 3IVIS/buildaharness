import { defineConfig } from 'vitest/config'

// Without this, vitest takes the repo root's config, whose setup file paths are relative to the root.
export default defineConfig({ test: { environment: 'node' } })
