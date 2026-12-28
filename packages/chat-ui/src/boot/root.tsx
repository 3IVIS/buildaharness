import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { App } from '../App'
import { TermsGate } from '../components/TermsGate'
import { KeyLockGate } from '../shared-ui/KeyLockGate'
import { OpenRouterGate } from '../shared-ui/OpenRouterConnect'
import { takeOpenRouterReturn } from '../shared-ui/openrouter-session'
import { keepOpenRouterKeyForChat } from '../shared-ui/openrouter-keep'

/** The chat itself, loaded after the first screen (boot.ts). */
export function mount(root: HTMLElement): void {
  // At once, so the code leaves the address bar even while the terms or the passphrase are asked for.
  takeOpenRouterReturn()
  createRoot(root).render(
    <StrictMode>
      <TermsGate>
        <KeyLockGate>
          <OpenRouterGate keep={keepOpenRouterKeyForChat}>
            <App />
          </OpenRouterGate>
        </KeyLockGate>
      </TermsGate>
    </StrictMode>,
  )
}
