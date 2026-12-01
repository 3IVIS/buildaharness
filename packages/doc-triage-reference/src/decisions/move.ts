// The design's decision "move" (and its undo): files go to needs-action/ only after a person approved what was shown.
import { createApprovals, createFileMover, fileStore, adapterLogStore, type Approvals, type FileMover, type FsBackend, type MemoryAdapter } from '@buildaharness/runtime'

/** The design's numbers for the decision. */
export const MOVE = { maxMoves: 100, retain: 20 } as const

export function createMover(fs: FsBackend, root: string, adapter: MemoryAdapter): FileMover {
  return createFileMover({
    fs,
    root,
    // The fingerprint is the default: size and SHA-256 of the text reading. That is exact for text, which is all this app reads.
    store: adapterLogStore(adapter, { prefix: 'moves:', retain: MOVE.retain }),
    maxMoves: MOVE.maxMoves,
  })
}

/** Only `approve` of this applies a move or an undo, and only the screen or command line holds it. */
export function createMoveApprovals(fs: FsBackend, pendingDir: string, mover: FileMover): Approvals {
  return createApprovals({ store: fileStore(fs, pendingDir), kinds: { move: mover.moveKind, undo: mover.undoKind } })
}
