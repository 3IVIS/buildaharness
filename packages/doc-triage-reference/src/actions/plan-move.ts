import { documentJudgeParts, judgedRecords, listDocuments, type ActionSpec, type DocumentFolder, type FileMover, type RecordStore } from '@buildaharness/runtime'
import { z } from 'zod'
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

export function planMove(deps: PlanMoveDeps): ActionSpec<z.infer<typeof Input>, PlanMoveResult> {
  const parts = documentJudgeParts(deps.folder)
  return {
    input: Input,
    stop: 'none',
    takesMessages: false,
    async run(_input, ctx) {
      const found = await listDocuments(deps.folder)
      // Only an answer about the file as it is now: a changed file is judged again first.
      const current = await judgedRecords(found.documents.filter((d) => !d.id.startsWith(`${DESTINATION}/`)), parts, deps.judged)
      const wanted = current.filter((j) => j.record.needsAction).map((j) => ({ from: j.id, to: `${DESTINATION}/${j.id}` }))
      // The mover keeps the moves it would stage, says why it refused the others, and holds back what is over its limit.
      const plan = await deps.mover.planMoves(wanted)
      const notPlanned = plan.refused.map((r) => ({ id: r.from, reason: r.reason }))
      if (plan.moves.length === 0) return { staged: false, count: 0, waiting: 0, notPlanned, reason: 'No judged document needs action, or none is left to move.' }
      await ctx.stage('move', { moves: plan.moves })
      return { staged: true, count: plan.moves.length, waiting: plan.later.length, notPlanned }
    },
  }
}
