import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// The scripted Routines page for the Playwright spec (e2e/routines.spec.ts): the real RoutinesApp over scripted model calls, no key needed.
export default defineConfig({
  root: resolve(__dirname, 'e2e/routines-scripted'),
  plugins: [react()],
  resolve: { alias: { '/src': resolve(__dirname, 'src') } },
  server: { port: 4176, strictPort: true, host: '127.0.0.1', fs: { allow: [resolve(__dirname, '../..')] } },
})
