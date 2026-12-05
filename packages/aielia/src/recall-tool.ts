import {
  executeRecallTool, storeDigestReader, InMemoryDigestReader, recallPointerBlock as coreRecallPointerBlock,
  RECALL_MEMORY_TOOL, RECALL_TOOLS, RECALL_INDEX_LIMIT, RECALL_POINTER_LINE, type DigestReader,
} from '@buildaharness/runtime'

/**
 * Phase M3 (agent_memory_framework_plan.html), recall half: a read-only `recall_memory` tool over the episodic digests. The
 * tool, its result formatting and the reader seam are the shared part (`packages/runtime/src/parts/fact-memory-digest.ts`);
 * this file keeps the flag.
 *
 * Flag: AUDIT_RECALL_TOOL, default OFF, read only in `recallToolEnabled()`.
 */
export { executeRecallTool, storeDigestReader, InMemoryDigestReader, RECALL_MEMORY_TOOL, RECALL_TOOLS, RECALL_INDEX_LIMIT, RECALL_POINTER_LINE }
export type { DigestReader }

export function recallToolEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_RECALL_TOOL ?? '').trim().toLowerCase()
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(raw)
}

/** The one-line pointer that tells the model the digests exist; empty unless AUDIT_RECALL_TOOL is on and a digest exists. */
export function recallPointerBlock(reader: Pick<DigestReader, 'list'> | undefined): Promise<string> {
  return coreRecallPointerBlock(reader, reader !== undefined && recallToolEnabled())
}
