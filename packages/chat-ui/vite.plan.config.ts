import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { publicFileNames } from './public-file-names'

/**
 * The Plan page: its own entry, built apart from the chat app (which stays the desktop app's and the Vite default's front end).
 * The source lives in src/planner; only the HTML entry is in plan/.
 */
export default defineConfig({
  root: resolve(__dirname, 'plan'),
  base: process.env.CHAT_UI_BASE || '/',
  publicDir: resolve(__dirname, 'public'),
  plugins: [publicFileNames(), react()],
  resolve: { alias: { '/src': resolve(__dirname, 'src') } },
  build: { outDir: resolve(__dirname, 'dist-plan'), emptyOutDir: true },
  server: { port: 3013, fs: { allow: [resolve(__dirname)] } },
})
