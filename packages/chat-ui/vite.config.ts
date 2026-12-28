import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { planVizVendorPlugin } from './plan-viz-aliases'
import { preloadChatPlugin } from './preload-chat'
import { publicFileNames } from './public-file-names'

// The hosted browser trial is served from myaielia.com/chat, so its build needs
// base '/try/'. Local dev and the Tauri desktop build (which serves chat-ui/dist from
// the app root) must stay at '/'. The deploy-chat-ui workflow sets CHAT_UI_BASE=/chat/;
// nothing else does.
const base = process.env.CHAT_UI_BASE || '/'

export default defineConfig({
  base,
  plugins: [publicFileNames(), planVizVendorPlugin(), react(), preloadChatPlugin(base)],
  server: { port: 3010 },
})
