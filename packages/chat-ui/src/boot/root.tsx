import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { App } from '../App'
import { TermsGate } from '../components/TermsGate'
import { KeyLockGate } from '../shared-ui/KeyLockGate'

/** The chat itself, loaded after the first screen (boot.ts). */
export function mount(root: HTMLElement): void {
  createRoot(root).render(
    <StrictMode>
      <TermsGate>
        <KeyLockGate>
          <App />
        </KeyLockGate>
      </TermsGate>
    </StrictMode>,
  )
}
