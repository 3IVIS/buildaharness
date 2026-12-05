import type { ActionSpec, FileMover } from '@buildaharness/runtime'
import { z } from 'zod'

const Input = z.object({}).strict()

export interface UndoResult {
  staged: boolean
  reason?: string
}

export function undo(mover: FileMover): ActionSpec<z.infer<typeof Input>, UndoResult> {
  return {
    input: Input,
    stop: 'none',
    takesMessages: false,
    async run(_input, ctx) {
      const last = await mover.log.latestUndoable()
      if (!last) return { staged: false, reason: 'There is no move to undo.' }
      await ctx.stage('undo', { actionId: last.actionId })
      return { staged: true }
    },
  }
}
