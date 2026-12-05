// What an undo request asks, read before anything is undone. Pure; the surface calls the assistant and shows the notices.

/**
 * `/undo-action [id]`: no argument lists the revertible effects, an id stages a revert of that one (which then goes through the ordinary
 * approval). This only decides which of the two was asked for.
 */
export type UndoActionCommand = { kind: 'list' } | { kind: 'stage'; id: string }

export function parseUndoActionCommand(args: readonly string[]): UndoActionCommand {
  return args.length === 0 ? { kind: 'list' } : { kind: 'stage', id: args[0]! }
}

export type UndoRequestPlan = { nothingToUndo: true } | { nothingToUndo: false; wasPendingApproval: boolean }

/**
 * What an Undo must know from the transcript before it undoes the last turn: an empty transcript has nothing to undo, and a transcript
 * whose last message is not the assistant's is a turn still waiting for approval (no reply was appended).
 */
export function planUndo<M extends { role: string }>(transcriptBefore: readonly M[]): UndoRequestPlan {
  if (transcriptBefore.length === 0) return { nothingToUndo: true }
  return { nothingToUndo: false, wasPendingApproval: transcriptBefore[transcriptBefore.length - 1]!.role !== 'assistant' }
}
