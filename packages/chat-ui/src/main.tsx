import { isTauri } from '@tauri-apps/api/core'
import { boot } from './boot/boot'
import { chatComesNext } from './boot/first-screen'

async function load(): Promise<typeof import('./boot/root')> {
  // E2E only: publish the scripted-client / in-memory-FS factories on window before <App/> mounts
  // and builds its assistant, so a Playwright `addInitScript` can wire the B1 test hooks. The
  // `=== '1'` guard is constant-folded to `false` in production builds, so this dynamic import is
  // tree-shaken out entirely — the E2E runtime never ships to real users. See e2e/e2e-runtime.ts.
  if (import.meta.env.VITE_E2E === '1') {
    await import('./e2e/e2e-runtime')
  }
  return import('./boot/root')
}

// Desktop loads from disk and asks for its terms first; the E2E suite drives the chat itself. Neither gets the loading composer.
const composer = import.meta.env.VITE_E2E !== '1' && !isTauri() && chatComesNext(import.meta.env)

void boot(document.getElementById('root')!, load, { composer })
