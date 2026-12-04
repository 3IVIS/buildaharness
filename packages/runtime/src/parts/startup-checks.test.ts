import { describe, expect, it } from 'vitest'
import { startupProblem, createLazyPrompt } from './startup-checks'

describe('startupProblem', () => {
  it('passes a healthy start', () => {
    expect(startupProblem({ dataDir: '/d', approvalMode: 'decline', stdinIsTty: false })).toBeUndefined()
    expect(startupProblem({ dataDir: '/d', approvalMode: 'require-tty', stdinIsTty: true })).toBeUndefined()
  })
  it('reports a configuration problem first, with the advice', () => {
    expect(startupProblem({ dataDir: '/d', configProblem: 'x is missing', approvalMode: 'require-tty', stdinIsTty: false })).toBe(
      'Aielia cannot start with this configuration: x is missing\nFix it by setting the missing value (in the config file under /d, or via the matching ASSISTANT_* environment variable), or by turning that feature off, then start again.')
  })
  it('refuses require-tty without a terminal', () => {
    expect(startupProblem({ dataDir: '/d', approvalMode: 'require-tty', stdinIsTty: false })).toBe(
      'ASSISTANT_NON_INTERACTIVE_APPROVAL=require-tty is set, but stdin is not a real TTY (piped/scripted input). Refusing to start rather than fail confusingly at the first approval prompt — see README.md\'s "Non-interactive / scripted use" section for the alternative (ASSISTANT_NON_INTERACTIVE_APPROVAL=decline).')
  })
})

describe('createLazyPrompt', () => {
  it('opens on first question, trims, and closes once opened', async () => {
    let opened = 0, closed = 0
    const p = createLazyPrompt(() => { opened++; return { question: (_q, cb) => cb('  yes '), close: () => { closed++ } } })
    p.close()
    expect(opened).toBe(0)
    expect(await p.ask('?')).toBe('yes')
    expect(await p.ask('?')).toBe('yes')
    expect(opened).toBe(1)
    p.close()
    expect(closed).toBe(1)
  })
})
