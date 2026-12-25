// What the surfaces say when a conversation cannot be ended because one of its requests is being carried out: never that it was stopped.
import { describe, it, expect } from 'vitest'
import { RUNNING_NOTICE, clearConversationFlow, undoLastTurnFlow } from './chat-session-actions'
import { runUndoCommand } from './session-handlers'

describe('ending a conversation while a request is carried out', () => {
  const session = <A>(assistant: A) => ({ assistant: () => assistant, sessionId: () => 's' })

  it('the app Undo removes nothing from the screen and says why', async () => {
    const notices: (string | null)[] = []
    let dropped = false
    await undoLastTurnFlow({
      ...session({ getTranscript: async () => [1], undoLastTurn: async () => ({ undone: false, inProgress: true }), clearSession: async () => undefined }),
      plan: () => ({ nothingToUndo: false as const, wasPendingApproval: true }), notice: (t) => notices.push(t), dropEntries: () => (dropped = true), later: () => {},
    })
    expect(notices).toEqual([RUNNING_NOTICE])
    expect(dropped).toBe(false)
  })

  it('a clear that was refused leaves the screen as it is', async () => {
    let reset = false
    await clearConversationFlow({ ...session({ clearSession: async () => ({ inProgress: true }) }), reset: () => (reset = true) })
    expect(reset).toBe(false)
  })

  it('the terminal /undo says it was not undone', async () => {
    const state = { lastTurnToolSteps: [] } as unknown as Parameters<typeof runUndoCommand>[0]
    const text = await runUndoCommand(state, { transcript: async () => [], plan: () => ({ nothingToUndo: false, wasPendingApproval: true }), undoLast: async () => ({ undone: false, inProgress: true }) })
    expect(text).toContain('being carried out')
    expect(text).not.toContain('Removed')
  })
})
