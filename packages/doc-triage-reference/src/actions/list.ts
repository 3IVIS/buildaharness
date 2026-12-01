import { listDocuments, type DocumentFolder } from '@buildaharness/runtime'
import type { ActionSpec } from '@buildaharness/runtime'
import { z } from 'zod'

const Input = z.object({}).strict()

export interface ListResult {
  documents: { id: string; size: number }[]
  /** Everything left out, with why. For the person only: never sent to a model. */
  skippedPaths: { path: string; reason: string }[]
  truncated?: string
}

export function list(folder: DocumentFolder): ActionSpec<z.infer<typeof Input>, ListResult> {
  return {
    input: Input,
    stop: 'none',
    takesMessages: false,
    async run() {
      const found = await listDocuments(folder)
      return {
        documents: found.documents.map((d) => ({ id: d.id, size: d.size })),
        skippedPaths: found.skipped,
        ...(found.truncated ? { truncated: found.truncated } : {}),
      }
    },
  }
}
