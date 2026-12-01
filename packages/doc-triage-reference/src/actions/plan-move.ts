import { documentJudgeParts, escapeFileName, listDocuments, type ActionSpec, type DocumentFolder, type FileMover, type RecordStore } from '@buildaharness/runtime'
import { z } from 'zod'
import { MOVE } from '../decisions/move.js'
import type { Verdict } from '../judgements/needs-action.js'
import { DESTINATION } from '../ports.js'

const Input = z.object({}).strict()

export interface PlanMoveDeps {
  folder: DocumentFolder
  judged: RecordStore<Verdict>
  mover: FileMover
}

export interface PlanMoveResult {
  /** True when a decision is waiting for a person. Nothing has moved. */
  staged: boolean
  count: number
  /** Planned documents beyond the most one move takes: the next `move` plans them. */
  waiting: number
  /** Documents that need action but cannot be planned, with why. */
  notPlanned: { id: string; reason: string }[]
  reason?: string
}

/** A name the mover will make: no hidden or reordering characters, no backslash, no trailing dot or space in any part. */
const plainName = (id: string): boolean => escapeFileName(id) === id && id.split('/').every((part) => !/[. ]$/.test(part))

export function planMove(deps: PlanMoveDeps): ActionSpec<z.infer<typeof Input>, PlanMoveResult> {
  const parts = documentJudgeParts(deps.folder)
  return {
    input: Input,
    stop: 'none',
    takesMessages: false,
    async run(_input, ctx) {
      const found = await listDocuments(deps.folder)
      const planned: string[] = []
      const notPlanned: { id: string; reason: string }[] = []
      for (const doc of found.documents) {
        if (doc.id.startsWith(`${DESTINATION}/`)) continue
        const stored = await deps.judged.get(doc.id)
        // Only an answer about the file as it is now: a changed file is judged again first.
        if (!stored || stored.basis !== parts.basis(doc) || stored.record.needsAction !== true) continue
        if (plainName(doc.id)) planned.push(doc.id)
        else notPlanned.push({ id: doc.id, reason: 'its name has hidden characters or ends in a dot or a space' })
      }
      const moves = planned.slice(0, MOVE.maxMoves).map((id) => ({ from: id, to: `${DESTINATION}/${id}` }))
      const waiting = planned.length - moves.length
      if (moves.length === 0) return { staged: false, count: 0, waiting: 0, notPlanned, reason: 'No judged document needs action, or none is left to move.' }
      await ctx.stage('move', { moves })
      return { staged: true, count: moves.length, waiting, notPlanned }
    },
  }
}
