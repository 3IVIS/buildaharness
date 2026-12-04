// Chat's `.pending-actions/<id>.json` shape as a codec for `fileStore`: `{id, stagedAt, [chainedFrom,] kind, ...payload,
// [nextPendingActionId]}`, compact JSON. The claude-cli MCP server writes and rewrites the same files, so this is read and
// written byte for byte. Not used by any app yet; see plans/approvals_migration_plan.md.
import type { Pending } from './approval'

const KNOWN = new Set(['id', 'stagedAt', 'kind', 'chainedFrom', 'nextPendingActionId', 'formatVersion'])
/** Keys a format v2 record adds to Chat's. In a record without `formatVersion` 2 or higher they are payload, as before. */
const SHARED = ['basis', 'shown', 'fingerprint', 'origin', 'unknownOutcomes'] as const

export interface ChatPendingCodecOptions {
  /**
   * Written as `formatVersion` after `stagedAt`. Default: not written (today's bytes, version 1). Reading accepts it either way.
   * Version 2 is a superset of version 1: Chat's keys stay where they were and `basis`, `shown`, `fingerprint` (and `origin`,
   * `unknownOutcomes` when set) are added at the end, so a reader that knows only version 1 reads it as before.
   */
  formatVersion?: number
}

const isShown = (x: unknown): x is Pending['shown'] =>
  typeof x === 'object' && x !== null && typeof (x as { summary?: unknown }).summary === 'string' && typeof (x as { reversible?: unknown }).reversible === 'boolean'

export function chatPendingCodec(opts: ChatPendingCodecOptions = {}): { decode(raw: unknown): Pending | undefined; encode(p: Pending): unknown } {
  return {
    decode(raw) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
      const r = raw as Record<string, unknown>
      if (typeof r.id !== 'string' || typeof r.kind !== 'string' || typeof r.stagedAt !== 'string') return undefined
      const v2 = typeof r.formatVersion === 'number' && r.formatVersion >= 2
      const payload: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(r)) if (!KNOWN.has(k) && !(v2 && (SHARED as readonly string[]).includes(k))) payload[k] = v
      const fingerprint = v2 && typeof r.fingerprint === 'string' ? r.fingerprint : ''
      const shown = v2 && isShown(r.shown) ? r.shown : undefined
      // A version 1 record carries no preview or fingerprint: it has an empty fingerprint, which the shared approve refuses.
      // A version 2 record carries the fingerprint of its stored payload (see approval-trusted.ts).
      return {
        id: r.id,
        kind: r.kind,
        payload,
        basis: v2 && 'basis' in r ? r.basis : null,
        shown: shown ?? { summary: r.kind, reversible: false },
        fingerprint,
        ...(fingerprint === '' ? { legacy: true as const } : {}),
        stagedAt: r.stagedAt,
        ...(v2 && (r.origin === 'user' || r.origin === 'untrusted') ? { origin: r.origin } : {}),
        ...(v2 && typeof r.unknownOutcomes === 'number' ? { unknownOutcomes: r.unknownOutcomes } : {}),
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
        ...((opts.formatVersion ?? 1) >= 2
          ? {
              basis: p.basis, shown: p.shown, fingerprint: p.fingerprint,
              ...(p.origin ? { origin: p.origin } : {}),
              ...(p.unknownOutcomes ? { unknownOutcomes: p.unknownOutcomes } : {}),
            }
          : {}),
      }
    },
  }
}
