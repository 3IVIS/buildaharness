import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** The Routines page: its own entry, built apart from the chat app. The source lives in src/routines; only the HTML entry is in routines/. */
export default defineConfig({
  root: resolve(__dirname, 'routines'),
  base: process.env.CHAT_UI_BASE || '/',
  publicDir: resolve(__dirname, 'public'),
  plugins: [react()],
  resolve: { alias: { '/src': resolve(__dirname, 'src') } },
  build: { outDir: resolve(__dirname, 'dist-routines'), emptyOutDir: true },
  server: { port: 3014, fs: { allow: [resolve(__dirname)] } },
})
