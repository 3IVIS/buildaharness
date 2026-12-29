// Moving files inside a folder, with approval and undo (README.md, "Moving files"). A move is staged, shown exactly, approved against
// what was shown, logged before it is made, and undone only while the file is as the move left it. Browser-safe: all I/O is FsBackend.
import type { FsBackend } from '../memory/fs-backend'
import { NotAppliedError, type ActionKind } from './approval'
import { sha256Hex } from './canonical'
import { createChangeLog, undoKind, type ChangeLog, type ChangeLogStore, type Subject, type UndoOutcome } from './change-log'
import { escapeFileName } from './documents'
import { assertRealPathInWorkspace, PathOutsideWorkspaceError, resolveInWorkspace, comparableRealPath } from './workspace-path'

/** Where a file is, and what it holds: the state a move changes and an undo checks. */
export interface MoveState {
  at: 'from' | 'to'
  /** Of the content at that place, see `FileMoverOptions.fingerprint`. */
  fingerprint: string
}

export interface MoveRequest {
  /** Relative to the folder, or absolute inside it. */
  from: string
  to: string
}

export interface MovePayload { moves: MoveRequest[] }

export interface MoveResult {
  /** The change-log id of this move, for `undoKind`. */
  actionId: string
  /** The sources that were moved (shown escaped, as in the preview). */
  moved: string[]
  failed: { id: string; reason: string }[]
}

/** What `planMoves` made of a list of wanted moves. */
export interface MovePlan {
  /** Moves staging accepts, as one payload: `approvals.stage('move', { moves })`. At most `maxMoves`. */
  moves: MoveRequest[]
  /** Moves left out, with why. The reason names files escaped, so it is safe to show; `from` and `to` are as given. */
  refused: { from: string; to: string; reason: string }[]
  /** Acceptable moves beyond `maxMoves`: plan them again after this one is done. */
  later: MoveRequest[]
}

export interface FileMoverOptions {
  fs: FsBackend
  root: string
  store: ChangeLogStore
  /**
   * What identifies a file's content, `undefined` when it does not exist. Default: size and SHA-256 of the file read as text. That is
   * exact for text, and for other files only up to what a text reading keeps: give a byte-exact one (app-node: `nodeFileFingerprint`).
   */
  fingerprint?: (path: string) => Promise<string | undefined>
  /** Most files in one move (default 200). Also the change log's ceiling. */
  maxMoves?: number
  /** Folder names a move may not touch, source or destination. Default: the app's own bookkeeping folders, `.git`, `node_modules`. */
  protectedFolders?: string[]
  /** Time and ids, for tests. */
  now?: () => number
  newId?: () => string
}

export interface FileMover {
  /** The log: `list`, `latestUndoable`, `previewUndo`. Its kind is `file_move`. */
  log: ChangeLog<MoveState>
  /**
   * Checks wanted moves one by one with the rules staging uses, and keeps the ones that pass, so one bad name does not refuse the
   * rest (staging itself is all or nothing). Nothing is moved or staged. A move that duplicates an earlier source or destination,
   * or whose destination is another planned file, is refused too. Checked now: staging checks again.
   */
  planMoves(requests: readonly MoveRequest[]): Promise<MovePlan>
  /** An approval kind, payload `{moves: [{from, to}]}`. */
  moveKind: ActionKind<MovePayload, MoveResult>
  /** An approval kind, payload `{actionId}`: undo of a move, shown as "move back". */
  undoKind: ActionKind<{ actionId: string }, UndoOutcome>
}

const KIND = 'file_move'
const DEFAULT_PROTECTED = ['.pending-actions', '.undo-log', '.changes', '.git', 'node_modules']
const MAX_SEGMENT = 255
const MAX_PATH = 1024
/** Never in a name we create: controls, hidden or reordering marks, backslash, the replacement character. */
const BAD_NAME = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufffd\\]/u

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const parent = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

interface Place { from: string; to: string }

export function createFileMover(o: FileMoverOptions): FileMover {
  const { fs, root } = o
  if (!fs.rename) throw new Error('Moving files needs a file backend with rename: copy-and-delete could lose a file')
  if (!fs.stat) throw new Error('Moving files needs a file backend with stat')
  const stat = (path: string) => fs.stat!(path)
  const rename = (from: string, to: string) => fs.rename!(from, to)
  const maxMoves = o.maxMoves ?? 200
  const guarded = new Set((o.protectedFolders ?? DEFAULT_PROTECTED).map((n) => n.toLowerCase()))
  const fingerprintOf = o.fingerprint ?? (async (path: string): Promise<string | undefined> => {
    const info = await stat(path)
    const text = info ? await fs.readTextFile(path) : undefined
    return text === undefined ? undefined : `${info!.size}:${await sha256Hex(text)}`
  })
  const realRoot = (): string => resolveInWorkspace(root, root)
  const rel = (path: string): string => path.slice(realRoot().length + 1)

  /** Inside the folder as text and after links; not in a protected folder. Throws otherwise. */
  async function inside(path: string): Promise<string> {
    if (/[\\\u0000]/.test(path)) throw new Error(`${escapeFileName(path)} has a backslash or a NUL: not supported`)
    const resolved = resolveInWorkspace(root, path)
    if (resolved === realRoot()) throw new PathOutsideWorkspaceError(path)
    await assertRealPathInWorkspace(fs, root, resolved)
    if (rel(resolved).split('/').some((s) => guarded.has(s.toLowerCase()))) throw new Error(`${escapeFileName(rel(resolved))} is in a folder that moves may not touch`)
    return resolved
  }
  /** A path we are asked to create must be an ordinary name. */
  function assertNewName(path: string): void {
    if (path.length > MAX_PATH) throw new Error('The destination path is too long')
    for (const segment of rel(path).split('/')) {
      if (segment.length > MAX_SEGMENT) throw new Error('A name in the destination is too long')
      if (BAD_NAME.test(segment)) throw new Error(`The destination ${escapeFileName(rel(path))} has a character that is not allowed in a name`)
      if (/[. ]$/.test(segment)) throw new Error(`The destination ${escapeFileName(rel(path))} has a name ending in a dot or a space`)
    }
  }
  /** Not a link: a link is not moved, so what is moved is what was shown. */
  async function assertNotLink(path: string): Promise<void> {
    if (!fs.realpath) return
    const real = comparableRealPath(await fs.realpath(path))
    const realParent = comparableRealPath(await fs.realpath(parent(path)))
    if (real !== `${realParent}/${nameOf(path)}`) throw new Error(`${escapeFileName(rel(path))} is a link: links are not moved`)
  }

  const subject: Subject<MoveState> = {
    async read(_id, locator) {
      const { from, to } = await places(locator)
      const [a, b] = [await stat(from), await stat(to)]
      if (a && b) throw new Error('both places exist')
      const found = a ? { at: 'from' as const, path: from, info: a } : b ? { at: 'to' as const, path: to, info: b } : undefined
      if (!found) return null
      if (found.info.isDirectory) throw new Error('a folder is not a file')
      const fingerprint = await fingerprintOf(found.path)
      return fingerprint === undefined ? null : { at: found.at, fingerprint }
    },
    async write(changes) {
      const out: { id: string; error?: string }[] = []
      for (const change of changes) {
        try {
          if (!change.to) throw new Error('A move has no state where the file does not exist')
          const { from, to } = await places(change.locator)
          const [source, target] = change.to.at === 'to' ? [from, to] : [to, from]
          if (await stat(target)) throw new Error(`${escapeFileName(rel(target))} already exists`)
          const info = await stat(source)
          if (!info || info.isDirectory) throw new Error(`${escapeFileName(rel(source))} is not there`)
          await assertNotLink(source)
          await fs.mkdir(parent(target))
          await assertRealPathInWorkspace(fs, root, target)
          await rename(source, target)
          out.push({ id: change.id })
        } catch (e) {
          out.push({ id: change.id, error: message(e) })
        }
      }
      return out
    },
    same: (a, b) => a === b || (a !== null && b !== null && a.at === b.at && a.fingerprint === b.fingerprint),
  }

  /** A log record on disk is untrusted: both paths are checked again each time. */
  async function places(locator: unknown): Promise<Place> {
    const l = locator as Partial<Place> | null
    if (!l || typeof l.from !== 'string' || typeof l.to !== 'string') throw new Error('The log entry has no places')
    return { from: await inside(l.from), to: await inside(l.to) }
  }

  const log = createChangeLog<MoveState>({
    kind: KIND, subject, store: o.store, ceiling: maxMoves,
    ...(o.now ? { now: o.now } : {}), ...(o.newId ? { newId: o.newId } : {}),
  })

  interface Planned { id: string; label: string; place: Place; fingerprint: string }

  /** Checks every move and returns what is shown. Throws with the first thing wrong. No effects. */
  async function plan(payload: MovePayload): Promise<Planned[]> {
    const planned: Planned[] = []
    const sources = new Set<string>()
    const targets = new Set<string>()
    for (const move of payload.moves) {
      const from = await inside(move.from)
      const to = await inside(move.to)
      const id = escapeFileName(rel(from))
      const label = `${id} -> ${escapeFileName(rel(to))}`
      if (from === to) throw new Error(`${id} is moved onto itself`)
      assertNewName(to)
      if (sources.has(from)) throw new Error(`${id} is listed twice`)
      if (targets.has(to)) throw new Error(`Two files would be moved to ${escapeFileName(rel(to))}`)
      sources.add(from)
      targets.add(to)
      const info = await stat(from)
      if (!info) throw new Error(`${id} does not exist`)
      if (info.isDirectory) throw new Error(`${id} is a folder: only files are moved`)
      await assertNotLink(from)
      if (await stat(to)) throw new Error(`${escapeFileName(rel(to))} already exists: a move never replaces a file`)
      const above = await stat(parent(to))
      if (above && !above.isDirectory) throw new Error(`${escapeFileName(rel(parent(to)))} is a file, not a folder`)
      const fingerprint = await fingerprintOf(from)
      if (fingerprint === undefined) throw new Error(`${id} cannot be read`)
      planned.push({ id, label, place: { from, to }, fingerprint })
    }
    for (const p of planned) if (sources.has(p.place.to)) throw new Error(`${escapeFileName(rel(p.place.to))} is both a destination and a file to be moved`)
    return planned
  }

  async function planMoves(requests: readonly MoveRequest[]): Promise<MovePlan> {
    const refused: MovePlan['refused'] = []
    const accepted: { request: MoveRequest; place: Place; id: string }[] = []
    const sources = new Set<string>()
    const targets = new Set<string>()
    for (const request of requests) {
      const { from, to } = (request ?? {}) as Partial<MoveRequest>
      try {
        if (typeof from !== 'string' || typeof to !== 'string' || !from || !to || from.length > MAX_PATH || to.length > MAX_PATH) throw new Error('Each move needs "from" and "to" as paths')
        const [one] = await plan({ moves: [{ from, to }] })
        const place = one!.place
        if (sources.has(place.from)) throw new Error(`${one!.id} is listed twice`)
        if (targets.has(place.to)) throw new Error(`Two files would be moved to ${escapeFileName(rel(place.to))}`)
        sources.add(place.from)
        targets.add(place.to)
        accepted.push({ request: { from, to }, place, id: one!.id })
      } catch (e) {
        refused.push({ from: String(from), to: String(to), reason: message(e) })
      }
    }
    const kept: MoveRequest[] = []
    for (const a of accepted) {
      if (sources.has(a.place.to)) refused.push({ ...a.request, reason: `${escapeFileName(rel(a.place.to))} is both a destination and a file to be moved` })
      else kept.push(a.request)
    }
    return { moves: kept.slice(0, maxMoves), refused, later: kept.slice(maxMoves) }
  }

  const moveKind: ActionKind<MovePayload, MoveResult> = {
    parse(raw) {
      const moves = (raw as { moves?: unknown } | null)?.moves
      if (!Array.isArray(moves) || moves.length === 0) throw new Error('"moves" must be a list with at least one move')
      if (moves.length > maxMoves) throw new Error(`At most ${maxMoves} files can be moved at once`)
      return {
        moves: moves.map((m: unknown) => {
          const { from, to } = (m ?? {}) as Partial<MoveRequest>
          if (typeof from !== 'string' || typeof to !== 'string' || !from || !to || from.length > MAX_PATH || to.length > MAX_PATH) throw new Error('Each move needs "from" and "to" as paths')
          return { from, to }
        }),
      }
    },
    lockKey: () => `${KIND}:${realRoot()}`,
    async preview(payload) {
      const planned = await plan(payload)
      return {
        basis: { moves: planned.map((p) => ({ from: p.place.from, to: p.place.to, fingerprint: p.fingerprint })) },
        shown: {
          summary: `Move ${planned.length} file${planned.length === 1 ? '' : 's'}`,
          details: planned.map((p) => p.label).join('\n'),
          items: planned.map((p) => ({ id: p.id, label: p.label })),
          reversible: true,
        },
      }
    },
    async apply(payload, ctx) {
      let chosen: Planned[]
      try {
        const planned = await plan(payload)
        const basis = (ctx.basis as { moves?: { from: string; to: string; fingerprint: string }[] } | null)?.moves ?? []
        chosen = planned.filter((p) => !ctx.items || ctx.items.includes(p.id))
        for (const p of chosen) {
          const seen = basis.find((b) => b.from === p.place.from)
          if (!seen || seen.to !== p.place.to || seen.fingerprint !== p.fingerprint) throw new Error(`${p.id} changed after it was shown`)
        }
      } catch (e) {
        throw new NotAppliedError(message(e))
      }
      if (chosen.length === 0) throw new NotAppliedError('Nothing to move')
      const preview = await log.preview(chosen.map((p) => ({
        id: p.id,
        locator: p.place,
        next: (before: MoveState | null) => (before && before.at === 'from' ? { at: 'to' as const, fingerprint: before.fingerprint } : before),
      })))
      const result = await log.apply(preview, { label: `Move ${chosen.length} file${chosen.length === 1 ? '' : 's'}`, confirmed: true })
      if (result.status === 'applied' || result.status === 'partial') {
        return { actionId: result.record.actionId, moved: result.record.entries.map((e) => e.id), failed: result.failed }
      }
      throw new NotAppliedError(result.status === 'failed' ? result.error : result.status === 'nothing' ? 'Nothing was moved: the files are already where they were to go' : `Not applied: ${result.status}`)
    },
  }

  const base = undoKind(log)
  const undoMoveKind: ActionKind<{ actionId: string }, UndoOutcome> = {
    ...base,
    async preview(payload) {
      const shown = await base.preview(payload)
      const p = await log.previewUndo(payload.actionId)
      const back = p.restorable.map((e) => {
        const where = e.locator as Partial<Place> | undefined
        const [now, was] = e.after?.at === 'to' ? [where?.to, where?.from] : [where?.from, where?.to]
        return typeof now === 'string' && typeof was === 'string' ? `${escapeFileName(rel(now))} -> ${escapeFileName(rel(was))}` : `${e.id}`
      })
      return { basis: shown.basis, shown: { ...shown.shown, summary: `Undo: ${p.label ?? payload.actionId}`, details: back.join('\n') } }
    },
  }

  return { log, planMoves, moveKind, undoKind: undoMoveKind }
}
