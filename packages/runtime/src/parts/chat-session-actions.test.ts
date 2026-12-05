import { describe, it, expect } from 'vitest'
import { declineApprovalFlow, submitChatMessage, clearConversationFlow, deleteAllDataFlow, exportTranscriptFlow, memoryPanelActionFlow, openPanelFlow, undoLastTurnFlow, UNDO_NOTICE_EXCHANGE, UNDO_NOTICE_PENDING } from './chat-session-actions'

const make = (log: string[], transcript: string[] = ['u', 'a'], undone = true) => ({
  getTranscript: async () => transcript,
  clearSession: async (id: string) => void log.push(`clear ${id}`),
  undoLastTurn: async () => ({ undone }),
})

describe('session actions', () => {
  it('undoes, says so, clears the notice later and drops the lines', async () => {
    const log: string[] = []
    const base = { sessionId: () => 's', notice: (t: string | null) => log.push(`notice ${t}`), dropEntries: (w: boolean) => log.push(`drop ${w}`), later: (fn: () => void) => fn() }
    await undoLastTurnFlow({ ...base, assistant: () => make(log), plan: () => ({ nothingToUndo: false, wasPendingApproval: false }) })
    expect(log).toEqual([`notice ${UNDO_NOTICE_EXCHANGE}`, 'notice null', 'drop false'])
    log.length = 0
    await undoLastTurnFlow({ ...base, assistant: () => make(log), plan: () => ({ nothingToUndo: false, wasPendingApproval: true }) })
    expect(log[0]).toBe(`notice ${UNDO_NOTICE_PENDING}`)
  })
  it('does nothing when there is nothing to undo, nothing was undone or there is no assistant', async () => {
    const log: string[] = []
    const base = { sessionId: () => 's', notice: () => log.push('n'), dropEntries: () => log.push('d') }
    await undoLastTurnFlow({ ...base, assistant: () => make(log), plan: () => ({ nothingToUndo: true, wasPendingApproval: false }) })
    await undoLastTurnFlow({ ...base, assistant: () => make(log, ['u'], false), plan: () => ({ nothingToUndo: false, wasPendingApproval: false }) })
    await undoLastTurnFlow({ ...base, assistant: () => null, plan: () => ({ nothingToUndo: false, wasPendingApproval: false }) })
    expect(log).toEqual([])
  })
  it('clears and resets; exports only a transcript that has something in it', async () => {
    const log: string[] = []
    await clearConversationFlow({ assistant: () => make(log), sessionId: () => 's', reset: () => log.push('reset') })
    await exportTranscriptFlow({ assistant: () => make(log, []), sessionId: () => 's', save: () => log.push('saved empty') })
    await exportTranscriptFlow({ assistant: () => make(log), sessionId: () => 's', save: (t) => log.push(`saved ${t.length}`) })
    expect(log).toEqual(['clear s', 'reset', 'saved 2'])
  })
  it('deletes everything only after a yes, even when the session cannot be cleared', async () => {
    const log: string[] = []
    const failing = { clearSession: async () => { throw new Error('x') } }
    const ports = (yes: boolean) => ({ assistant: () => failing, sessionId: () => 's', confirm: () => yes, deleteData: async () => void log.push('deleted'), reload: () => log.push('reload') })
    await deleteAllDataFlow(ports(false))
    await deleteAllDataFlow(ports(true))
    expect(log).toEqual(['deleted', 'reload'])
  })
  it('opens a panel as loading first, then with the data', async () => {
    const log: string[] = []
    const ports = (a: string | null) => ({ assistant: () => a, sessionId: () => 's', show: () => log.push('show'), loading: () => log.push('loading'), set: (d: string) => log.push(`set ${d}`), load: async (x: string, id: string) => `${x}/${id}` })
    await openPanelFlow(ports(null))
    await openPanelFlow(ports('A'))
    expect(log).toEqual(['show', 'loading', 'show', 'loading', 'set A/s'])
  })
  it('runs a memory action busy, then reloads, and clears busy on failure', async () => {
    const log: string[] = []
    const p = { assistant: () => 'A', busy: (on: boolean) => log.push(`busy ${on}`), message: (l: string) => log.push(`msg ${l}`), reload: async () => void log.push('reload') }
    await memoryPanelActionFlow(p, async (a) => `done ${a}`)
    await expect(memoryPanelActionFlow(p, async () => { throw new Error('no') })).rejects.toThrow('no')
    expect(log).toEqual(['busy true', 'msg done A', 'reload', 'busy false', 'busy true', 'busy false'])
    await memoryPanelActionFlow({ ...p, assistant: () => null }, async () => 'x')
    expect(log).toHaveLength(6)
  })

  it('sends Send to the command, the setup, the queue or the model', () => {
    const log: string[] = []
    const base = { answerCommand: (m: string) => m === '/why', keyMissing: () => false, busy: () => false, steeringEnabled: () => false, needSetup: () => log.push('setup'), queue: (m: string) => log.push(`queue ${m}`), send: (m: string) => log.push(`send ${m}`) }
    submitChatMessage(base, '  /why ')
    submitChatMessage(base, '   ')
    submitChatMessage(base, ' hi ')
    submitChatMessage({ ...base, keyMissing: () => true }, 'hi')
    submitChatMessage({ ...base, busy: () => true }, 'ignored')
    submitChatMessage({ ...base, busy: () => true, steeringEnabled: () => true }, 'steer')
    expect(log).toEqual(['send hi', 'setup', 'queue steer'])
  })
  it('resumes a staged decline and records a message-level one now or later', () => {
    const log: string[] = []
    const p = (running: boolean) => ({ resume: () => log.push('resume'), deferRecord: () => log.push('defer'), record: () => log.push('record'), turnRunning: () => running })
    declineApprovalFlow(p(true), 'act')
    declineApprovalFlow(p(true), undefined)
    declineApprovalFlow(p(false), undefined)
    expect(log).toEqual(['resume', 'defer', 'record'])
  })
})
