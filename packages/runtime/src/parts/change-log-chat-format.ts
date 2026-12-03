// Chat's `.undo-log/<id>.json` entries as a codec for `fileLogStore`. Two flat shapes, compact JSON:
//   write: {id, appliedActionId, kind:'write', path, [previousContent,] appliedAt, undoable, [reason]}
//   shell: {id, appliedActionId, kind:'shell', command, appliedAt, undoable, added, modified, deleted, unsnapshottableChanges | reason}
// Read into a LogRecord (id -> actionId, appliedAt -> at, items -> entries with `locator.change`, the rest in `extra`) and written
// back byte for byte. Chat's entries record no state after the change, so every entry is `unchecked`. Not used by any app yet;
// see plans/approvals_migration_plan.md.
import type { ChangeEntry, LogRecord } from './change-log'

type Str = string | undefined
const isObj = (x: unknown): x is Record<string, any> => typeof x === 'object' && x !== null && !Array.isArray(x)
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
const files = (x: unknown): { path: string; previousContent: string }[] =>
  Array.isArray(x) ? x.filter((v) => isObj(v) && typeof v.path === 'string').map((v) => ({ path: v.path, previousContent: v.previousContent })) : []

export interface ChatUndoCodecOptions {
  formatVersion?: number
}

export function chatUndoCodec(opts: ChatUndoCodecOptions = {}): { decode(raw: unknown): LogRecord<any> | undefined; encode(r: LogRecord<any>): unknown } {
  const version = opts.formatVersion !== undefined ? { formatVersion: opts.formatVersion } : {}
  return {
    decode(raw) {
      if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.appliedAt !== 'string' || typeof raw.appliedActionId !== 'string') return undefined
      const undoable = raw.undoable === true
      const reason: string = typeof raw.reason === 'string' ? raw.reason : ''
      const base = { actionId: raw.id, at: raw.appliedAt, status: 'applied' as const }
      if (raw.kind === 'write' && typeof raw.path === 'string') {
        const entries: ChangeEntry<any>[] = undoable && 'previousContent' in raw ? [{ id: raw.path, before: raw.previousContent ?? null, after: null, unchecked: true }] : []
        return { ...base, kind: 'write', label: raw.path, entries, notUndoable: undoable ? [] : [{ id: raw.path, reason }], extra: { appliedActionId: raw.appliedActionId } }
      }
      if (raw.kind === 'shell' && typeof raw.command === 'string') {
        const entries: ChangeEntry<any>[] = [
          ...strs(raw.added).map((id) => ({ id, before: null, after: null, unchecked: true, locator: { change: 'added' } })),
          ...files(raw.modified).map((f) => ({ id: f.path, before: f.previousContent, after: null, unchecked: true, locator: { change: 'modified' } })),
          ...files(raw.deleted).map((f) => ({ id: f.path, before: f.previousContent, after: null, unchecked: true, locator: { change: 'deleted' } })),
        ]
        return {
          ...base, kind: 'shell', label: raw.command, entries: undoable ? entries : [],
          notUndoable: undoable ? [] : [{ id: raw.command, reason }],
          extra: { appliedActionId: raw.appliedActionId, ...(undoable ? { unsnapshottableChanges: strs(raw.unsnapshottableChanges) } : {}) },
        }
      }
      return undefined
    },
    encode(r) {
      const x = r.extra ?? {}
      const undoable = r.notUndoable.length === 0
      const head = { id: r.actionId, ...version, appliedActionId: x.appliedActionId }
      if (r.kind === 'write') {
        const path = r.label
        if (!undoable) return { ...head, kind: 'write', path, appliedAt: r.at, undoable: false, reason: r.notUndoable[0]!.reason }
        const e = r.entries[0]
        return { ...head, kind: 'write', path, previousContent: e ? e.before : null, appliedAt: r.at, undoable: true }
      }
      if (r.kind === 'shell') {
        if (!undoable) return { ...head, kind: 'shell', command: r.label, appliedAt: r.at, undoable: false, reason: r.notUndoable[0]!.reason }
        const of = (c: string): ChangeEntry<any>[] => r.entries.filter((e) => (e.locator as { change?: Str } | undefined)?.change === c)
        return {
          ...head, kind: 'shell', command: r.label, appliedAt: r.at, undoable: true,
          added: of('added').map((e) => e.id),
          modified: of('modified').map((e) => ({ path: e.id, previousContent: e.before })),
          deleted: of('deleted').map((e) => ({ path: e.id, previousContent: e.before })),
          unsnapshottableChanges: x.unsnapshottableChanges ?? [],
        }
      }
      throw new Error(`The Chat undo log has no shape for kind "${r.kind}"`)
    },
  }
}
