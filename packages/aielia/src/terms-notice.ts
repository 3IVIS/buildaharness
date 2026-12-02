/**
 * One-time terms notice for the CLI. Printed before the first-run setup, and acknowledged by pressing
 * Enter. The acknowledgement (the terms version) is stored beside the update-check cache, so a new
 * TERMS_VERSION asks once more. Scripted/piped runs (no TTY) skip it entirely — there is nobody to ask.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileConsentStore } from '@buildaharness/app-node'
import { hasConsented, runConsentGate } from '@buildaharness/runtime'
import { CLI_TERMS_LINES, CLI_TERMS_PROMPT, TERMS_VERSION } from './terms-text.js'

// The gate is the shared consent_gate part; this file holds the notice text and where the CLI keeps the record.
const defaultDataDir = (): string => join(homedir(), '.buildaharness', 'personal-assistant')
const store = (dataDir: string) => fileConsentStore(join(dataDir, 'terms-accepted.json'))

export function hasAcceptedTerms(dataDir: string = defaultDataDir()): boolean {
  return hasConsented(store(dataDir), TERMS_VERSION)
}

export interface TermsNoticeDeps {
  isInteractive: boolean
  ask: (question: string) => Promise<string>
  log: (line: string) => void
  dataDir?: string
  now?: () => Date
}

/** Shows the notice if this terms version hasn't been acknowledged yet. Returns true when it was shown and accepted. */
export function maybeShowTermsNotice(deps: TermsNoticeDeps): Promise<boolean> {
  return runConsentGate({
    store: store(deps.dataDir ?? defaultDataDir()),
    version: TERMS_VERSION,
    canAsk: deps.isInteractive,
    now: deps.now,
    show: async () => {
      deps.log('')
      for (const line of CLI_TERMS_LINES) deps.log(line)
      deps.log('')
      await deps.ask(CLI_TERMS_PROMPT)
    },
  })
}
