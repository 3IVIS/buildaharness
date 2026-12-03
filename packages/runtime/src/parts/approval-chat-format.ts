// Chat's `.pending-actions/<id>.json` shape as a codec for `fileStore`: `{id, stagedAt, [chainedFrom,] kind, ...payload,
// [nextPendingActionId]}`, compact JSON. The claude-cli MCP server writes and rewrites the same files, so this is read and
// written byte for byte. Not used by any app yet; see plans/approvals_migration_plan.md.
import type { Pending } from './approval'

const KNOWN = new Set(['id', 'stagedAt', 'kind', 'chainedFrom', 'nextPendingActionId', 'formatVersion'])

export interface ChatPendingCodecOptions {
  /** Written as `formatVersion` after `stagedAt`. Default: not written (today's bytes). Reading accepts it either way. */
  formatVersion?: number
}

export function chatPendingCodec(opts: ChatPendingCodecOptions = {}): { decode(raw: unknown): Pending | undefined; encode(p: Pending): unknown } {
  return {
    decode(raw) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
      const r = raw as Record<string, unknown>
      if (typeof r.id !== 'string' || typeof r.kind !== 'string' || typeof r.stagedAt !== 'string') return undefined
      const payload: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(r)) if (!KNOWN.has(k)) payload[k] = v
      // Chat records carry no preview or fingerprint: the approval is by id, after the person said yes in the conversation.
      return {
        id: r.id,
        kind: r.kind,
        payload,
        basis: null,
        shown: { summary: r.kind, reversible: false },
        fingerprint: '',
        stagedAt: r.stagedAt,
        ...(typeof r.nextPendingActionId === 'string' ? { nextId: r.nextPendingActionId } : {}),
        ...(r.chainedFrom === true ? { chainedFrom: true } : {}),
      }
    },
    encode(p) {
      return {
        id: p.id,
        stagedAt: p.stagedAt,
        ...(opts.formatVersion !== undefined ? { formatVersion: opts.formatVersion } : {}),
        ...(p.chainedFrom ? { chainedFrom: true } : {}),
        kind: p.kind,
        ...(p.payload as Record<string, unknown>),
        ...(p.nextId !== undefined ? { nextPendingActionId: p.nextId } : {}),
      }
    },
  }
}
