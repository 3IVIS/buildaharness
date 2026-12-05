// Approvals of node runs. The service only records that one is wanted and uses up one that was given; giving it is the
// operator's, from the command line. There is no way to approve over the network, so flow code cannot approve itself.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { jsonFiles, readJson, writeJson } from './store'

export interface ApprovalRecord {
  id: string
  status: 'pending' | 'approved' | 'denied'
  node: string
  runId: string
  step: string
  input: unknown
  config: unknown
}

/** Sorted-key JSON, so that equal values give equal text. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )
}

/** An approval is for one run, step, node version, input and settings; anything else asks again. */
export function approvalId(of: Omit<ApprovalRecord, 'id' | 'status'>): string {
  return createHash('sha256').update(canonical([of.runId, of.step, of.node, of.input, of.config])).digest('hex')
}

const ID = /^[0-9a-f]{64}$/

export function approvalStore(dir: string) {
  const path = (id: string) => {
    if (!ID.test(id)) throw new Error('that is not an approval id')
    return join(dir, `${id}.json`)
  }
  const get = (id: string) => readJson<ApprovalRecord>(path(id))
  return {
    get,
    /** 'approved' uses the approval up: it lets one run happen. Otherwise records that one is wanted. */
    async take(wanted: Omit<ApprovalRecord, 'id' | 'status'>): Promise<{ id: string; answer: ApprovalRecord['status'] }> {
      const id = approvalId(wanted)
      const found = await get(id)
      if (found?.status === 'approved') {
        // the rename succeeds for one caller only
        const used = `${path(id)}.${randomUUID()}.used`
        const won = await rename(path(id), used).then(() => true, () => false)
        await rm(used, { force: true })
        if (won) return { id, answer: 'approved' }
      } else if (found?.status === 'denied') {
        return { id, answer: 'denied' }
      }
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeJson(path(id), { ...wanted, id, status: 'pending' } satisfies ApprovalRecord)
      return { id, answer: 'pending' }
    },
    async list(): Promise<ApprovalRecord[]> {
      const records = await Promise.all((await jsonFiles(dir)).map((name) => readJson<ApprovalRecord>(join(dir, name))))
      return records.filter((r): r is ApprovalRecord => !!r)
    },
    async decide(id: string, approved: boolean): Promise<ApprovalRecord> {
      const found = await get(id)
      if (!found) throw new Error(`no approval is waiting with id ${id}`)
      const next: ApprovalRecord = { ...found, status: approved ? 'approved' : 'denied' }
      await writeJson(path(id), next)
      return next
    },
  }
}
