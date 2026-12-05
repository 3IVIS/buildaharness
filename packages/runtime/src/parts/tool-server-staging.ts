/**
 * Staging for a tool server that runs in its own process: it never applies an action, it writes the proposal as a pending-action file
 * (Chat's record shape, through `fileStore` and `chatPendingCodec`) for the parent to approve or decline. Two proposals of one process
 * are chained: the earlier record gets `nextPendingActionId`, the later one `chainedFrom`, so the parent surfaces the second after the
 * first resolves instead of dropping it. Staging is serialized, or two calls in flight would link the same predecessor and one link
 * would be lost. Every other field of the earlier record is kept as it is (a later format version's fields included).
 */
import type { FsBackend } from '../memory/fs-backend'
import { fileStore } from './approval-file-store'
import { chatPendingCodec } from './approval-chat-format'
import { trustedStamp } from './approval-trusted'

export interface ToolServerStagerPorts {
  fs: Pick<FsBackend, 'readTextFile' | 'writeTextFile' | 'mkdir' | 'removeFile' | 'readDir'> & Partial<FsBackend>
  /** Directory name under the workspace root. Default `.pending-actions`. */
  dirName?: string
  /** Format version 2 records (a superset of version 1): read at every call. Default off. */
  versionTwo?(): boolean
  newId?(): string
  now?(): string
}

export type StageablePayload = { kind: string } & Record<string, unknown>

export type ToolServerStager = ReturnType<typeof createToolServerStager>

export function createToolServerStager(ports: ToolServerStagerPorts) {
  const dirName = ports.dirName ?? '.pending-actions'
  let lastStagedId: string | undefined
  let chain: Promise<unknown> = Promise.resolve()

  async function stageNow(workspaceRoot: string, payload: StageablePayload): Promise<{ id: string }> {
    const id = (ports.newId ?? (() => crypto.randomUUID()))()
    const dir = `${workspaceRoot}/${dirName}`
    await ports.fs.mkdir(dir)
    let chainedFrom = false
    if (lastStagedId) {
      const prevPath = `${dir}/${lastStagedId}.json`
      try {
        const raw = await ports.fs.readTextFile(prevPath)
        if (raw === undefined) throw new Error('gone')
        const prev = JSON.parse(raw) as Record<string, unknown>
        prev.nextPendingActionId = id
        await ports.fs.writeTextFile(prevPath, JSON.stringify(prev))
        // Chained only if the link-back worked: an earlier action already resolved leaves this one its own chain head.
        chainedFrom = true
      } catch {
        // already resolved and its file gone: nothing to link
      }
    }
    const { kind, ...rest } = payload
    const v2 = ports.versionTwo?.() ?? false
    const stamp = v2 ? await trustedStamp(kind, rest) : { basis: null, shown: { summary: kind, reversible: false }, fingerprint: '' }
    await fileStore(ports.fs as FsBackend, dir, { ...chatPendingCodec(v2 ? { formatVersion: 2 } : {}), claim: 'in_place' }).put({
      id,
      kind,
      payload: rest,
      ...stamp,
      stagedAt: (ports.now ?? (() => new Date().toISOString()))(),
      ...(chainedFrom ? { chainedFrom: true } : {}),
    } as never)
    lastStagedId = id
    return { id }
  }

  return {
    stage(workspaceRoot: string, payload: StageablePayload): Promise<{ id: string }> {
      const run = chain.then(() => stageNow(workspaceRoot, payload))
      chain = run.then(() => undefined, () => undefined)
      return run
    },
  }
}
