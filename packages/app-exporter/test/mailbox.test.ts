// @vitest-environment node
// A design with a mailbox port is not exported: the host supplies the mail provider, and an export has no place for it.
import { describe, expect, it } from 'vitest'
import { ExportError } from '../src/index.js'
import { docTriage, exportDesign } from './designs.js'

describe('mailbox port', () => {
  it('is refused by every framework, naming the port', () => {
    const d = docTriage() as any
    d.settings.mayReadMail = { type: 'boolean', default: false }
    d.ports.inbox = { kind: 'mailbox', route: 'imap', read_setting: 'mayReadMail' }
    for (const runtime of ['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const) {
      try {
        exportDesign(d, { runtime })
        throw new Error('not refused')
      } catch (e) {
        expect(e).toBeInstanceOf(ExportError)
        expect(JSON.stringify((e as ExportError).issues)).toContain('ports.inbox')
      }
    }
  })
})
