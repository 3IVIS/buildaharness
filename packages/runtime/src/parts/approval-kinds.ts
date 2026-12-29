// Ready kinds of action: write a file in a workspace, run a shell command in it.
import type { FsBackend } from '../memory/fs-backend'
import { NotAppliedError, type ActionKind } from './approval'
import type { ClaimLock } from './approval-claim'
import { sha256Hex } from './canonical'
import { looksBinary } from './file-changes'
import { assertRealPathInWorkspace, resolveInWorkspace } from './workspace-path'

const text = (raw: unknown, key: string): string => {
  const value = (raw as Record<string, unknown> | null)?.[key]
  if (typeof value !== 'string') throw new Error(`"${key}" must be a string`)
  return value
}
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function inside(fs: FsBackend, root: string, path: string): Promise<string> {
  const resolved = resolveInWorkspace(root, path)
  await assertRealPathInWorkspace(fs, root, resolved)
  return resolved
}

const writing = new Map<string, Promise<unknown>>()

/**
 * Runs `work` alone for one real file: two names for it (a link), and two sets of approvals in one process, take turns, so the
 * second compares against what the first wrote. `lock` extends that to other tabs or processes.
 */
async function alone<T>(fs: FsBackend, resolved: string, lock: ClaimLock | undefined, work: () => Promise<T>): Promise<T> {
  const real = fs.realpath ? await fs.realpath(resolved).catch(() => resolved) : resolved
  const run = (writing.get(real) ?? Promise.resolve()).then(async () => {
    if (!lock) return work()
    const release = await lock.claim(`file-${(await sha256Hex(real)).slice(0, 32)}`).catch((e: unknown) => {
      throw new NotAppliedError(message(e))
    })
    if (!release) throw new NotAppliedError(`${resolved} is being written by someone else`)
    try {
      return await work()
    } finally {
      await release().catch(() => undefined)
    }
  })
  const tail = run.then(() => undefined, () => undefined)
  writing.set(real, tail)
  try {
    return await run
  } finally {
    if (writing.get(real) === tail) writing.delete(real)
  }
}

export interface FileWritePayload { path: string; content: string }
export interface FileWriteResult {
  path: string
  resolvedPath: string
  /** The content replaced; null for a new file. Absent when it was not text and so was not captured. */
  previousContent?: string | null
}

export function fileWriteKind(fs: FsBackend, root: string, opts: {
  /** The preview text, e.g. a diff. Default: the new content. */
  details?(path: string, before: string | null, after: string): string
  /** How the write is done, e.g. through a change log. Default: `fs.writeTextFile`. */
  write?(resolvedPath: string, content: string): Promise<void>
  /** A lock everyone who writes these files shares (`createFileLock`, `webLocksClaim`). Without it, writes are serialised in this process only. */
  lock?: ClaimLock
} = {}): ActionKind<FileWritePayload, FileWriteResult> {
  const hashOf = async (content: string | null): Promise<string | null> => (content === null ? null : sha256Hex(content))
  return {
    parse: (raw) => ({ path: text(raw, 'path'), content: text(raw, 'content') }),
    lockKey: ({ path }) => `file:${resolveInWorkspace(root, path)}`,
    async preview({ path, content }) {
      const resolved = await inside(fs, root, path)
      const before = (await fs.readTextFile(resolved)) ?? null
      const binary = before !== null && looksBinary(before)
      return {
        basis: { path: resolved, before: await hashOf(before) },
        shown: {
          summary: `${before === null ? 'Create' : 'Overwrite'} ${path}`,
          details: opts.details ? opts.details(path, before, content) : content,
          ...(binary ? { warnings: ['The existing file is not text: its current content cannot be restored.'] } : {}),
          reversible: !binary,
        },
      }
    },
    async apply({ path, content }, ctx) {
      let resolved: string
      try {
        resolved = await inside(fs, root, path)
      } catch (e) {
        throw new NotAppliedError(message(e))
      }
      return alone(fs, resolved, opts.lock, async () => {
        let before: string | null
        try {
          before = (await fs.readTextFile(resolved)) ?? null
          if ((await hashOf(before)) !== (ctx.basis as { before: string | null }).before) throw new Error(`${path} changed after it was shown`)
          // A new file may name folders that are not there yet. `resolved` has passed the workspace check, links included.
          const slash = resolved.lastIndexOf('/')
          if (before === null && slash > 0) await fs.mkdir(resolved.slice(0, slash))
        } catch (e) {
          throw new NotAppliedError(message(e))
        }
        if (opts.write) await opts.write(resolved, content)
        else await fs.writeTextFile(resolved, content)
        return { path, resolvedPath: resolved, ...(before !== null && looksBinary(before) ? {} : { previousContent: before }) }
      })
    },
  }
}

export interface ShellPayload { command: string; cwd: string }
/** Combined output, truncated by the executor. A non-zero exit is a result, not a failure. */
/** `durationMs`: how long the command itself ran, from a host that asks the person first (its call also waits for the answer). */
export interface ShellExecutionResult { output: string; exitCode: number | null; timedOut: boolean; durationMs?: number }

/** `execute` throws NotAppliedError when it knows the command never started; any other throw counts as "may have run". */
export function shellKind(
  fs: FsBackend,
  root: string,
  execute: (command: string, cwd: string, signal?: AbortSignal) => Promise<ShellExecutionResult>,
  opts: { reversible?: boolean } = {},
): ActionKind<ShellPayload, ShellExecutionResult> {
  return {
    parse: (raw) => ({ command: text(raw, 'command'), cwd: text(raw, 'cwd') }),
    async preview({ command, cwd }) {
      const resolved = await inside(fs, root, cwd)
      return {
        basis: { cwd: fs.realpath ? await fs.realpath(resolved) : resolved },
        shown: { summary: `Run: ${command}`, details: `${command}\nin ${resolved}`, reversible: opts.reversible ?? false },
      }
    },
    async apply({ command, cwd }, ctx) {
      let resolved: string
      try {
        resolved = await inside(fs, root, cwd)
      } catch (e) {
        throw new NotAppliedError(message(e))
      }
      return execute(command, resolved, ctx.signal)
    },
  }
}
