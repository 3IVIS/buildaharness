// What /undo and the apps' Undo button must know from the transcript before calling undoLastTurn: the shared `undo_requests` part.
// The notices shown to the user are each surface's own.
import type { UndoRequestPlan } from '@buildaharness/runtime'

export { planUndo } from '@buildaharness/runtime'
export type UndoPlan = UndoRequestPlan
