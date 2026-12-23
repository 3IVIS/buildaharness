import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// The scripted Plan page for the Playwright spec (e2e/planner.spec.ts): the real PlanApp over scripted model calls, no key needed.
export default defineConfig({
  root: resolve(__dirname, 'e2e/plan-scripted'),
  plugins: [react()],
  resolve: { alias: { '/src': resolve(__dirname, 'src') } },
  server: { port: 4175, strictPort: true, host: '127.0.0.1', fs: { allow: [resolve(__dirname, '../..')] } },
})
