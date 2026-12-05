import { describe, expect, it } from 'vitest'
import { runMemoryCommand, type MemoryCommandPorts } from './memory-command'

function ports(overrides: Partial<MemoryCommandPorts> = {}): MemoryCommandPorts {
  const message = async () => ({ message: 'done' })
  return {
    exportMemory: async () => undefined,
    show: async () => 'SHOWN',
    confirmPendingFact: async (s) => ({ s }),
    rejectPendingFact: async (s) => ({ s }),
    forgetFact: async () => ({ ok: true }),
    forgetDigests: async () => 2,
    memoryEvents: async () => [],
    memoryHistory: async () => [],
    memoryStatus: async () => ({}),
    forgetArchivedFact: async () => ({}),
    restoreArchivedMemory: message,
    listArchivedFacts: async () => [],
    restorableArchiveCount: async () => 0,
    setMemoryEnabled: async () => undefined,
    undoMemoryChange: message,
    acceptMemoryProposal: message,
    dismissMemoryProposal: message,
    consolidateMemory: async () => ({ status: 'done', message: 'ran' }),
    memoryProposals: async () => [],
    auditLogEnabled: () => true,
    format: { pendingOutcome: (k, o) => `${k}:${JSON.stringify(o)}`, events: () => 'E', history: () => 'H', status: () => 'S', archive: (_f, n) => `A${n}` },
    ...overrides,
  }
}

describe('memory command', () => {
  it('shows by default and leaves an export to the surface', async () => {
    expect(await runMemoryCommand([], ports())).toBe('SHOWN')
    let exported: string[] = []
    expect(await runMemoryCommand(['export', 'f.json'], ports({ exportMemory: async (a) => void (exported = a) }))).toBeUndefined()
    expect(exported).toEqual(['f.json'])
  })

  it('asks for a selector and words the result', async () => {
    expect(await runMemoryCommand(['confirm'], ports())).toBe('\nUsage: /memory confirm <n> or /memory confirm <category>\n')
    expect(await runMemoryCommand(['reject', '2'], ports())).toBe('\nrejected:{"s":"2"}\n')
    expect(await runMemoryCommand(['forget'], ports())).toBe('\nUsage: /memory forget <n> [erase]\n')
  })

  it('notes that the audit log still holds a forgotten fact unless it was erased or the log is off', async () => {
    expect(await runMemoryCommand(['forget', '1'], ports())).toContain('The audit log still holds its text')
    expect(await runMemoryCommand(['forget', '1', 'erase'], ports())).not.toContain('audit log')
    expect(await runMemoryCommand(['forget', '1'], ports({ auditLogEnabled: () => false }))).not.toContain('audit log')
  })

  it('counts forgotten digests and toggles writes', async () => {
    expect(await runMemoryCommand(['forget', 'digest'], ports({ forgetDigests: async () => 1 }))).toBe('\nForgot 1 session digest.\n')
    expect(await runMemoryCommand(['off'], ports())).toContain('Memory writes are OFF')
    expect(await runMemoryCommand(['on'], ports())).toBe('\nMemory writes are on.\n')
  })

  it('lists staged consolidation proposals without applying them', async () => {
    const text = await runMemoryCommand(['consolidate'], ports({ memoryProposals: async () => [{ kind: 'merge', text: 'x', reason: 'dup', touchesUserAsserted: true }] }))
    expect(text).toBe('\nProposed changes (nothing applied yet):\n  1. [merge] (touches something you said yourself) -> "x" dup\n  Use /memory consolidate accept <n> or dismiss <n>.\n')
    expect(await runMemoryCommand(['consolidate', 'accept', '1'], ports())).toBe('\ndone\n')
  })
})
