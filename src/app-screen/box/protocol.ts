// What the page and the box say to each other. Only plain data crosses (structured clone). The box runs the design reader over
// a stranger's design, so the page treats every message from it as untrusted.
export interface Port {
  post(message: unknown): void
  listen(listener: (message: unknown) => void): void
  /** Ends the box: nothing more goes in or comes out. */
  close?(): void
}

export type ToBox =
  | { t: 'init'; design: unknown; folders: Record<string, string>; dataDir: string; fs: string[] }
  | { t: 'start'; job: number; action: string; input?: unknown }
  | { t: 'resolve'; job: number; id: string; answer: unknown }
  | { t: 'records'; job: number }
  | { t: 'reply'; id: number; ok: true; value: unknown }
  | { t: 'reply'; id: number; ok: false; error: WireError }

export type FromBox =
  | { t: 'ready' }
  | { t: 'refused'; message: string }
  | { t: 'call'; id: number; method: string; args: unknown[] }
  | { t: 'event'; job: number; event: unknown }
  | { t: 'done'; job: number; outcome: unknown }

/** An error as data. `cap` is kept so the box can raise the error the parts stop on. */
export interface WireError { message: string; cap?: { capUsd: number; spentUsd: number } }

export const FS_METHODS = ['readTextFile', 'writeTextFile', 'createTextFile', 'removeFile', 'mkdir', 'readDir', 'stat', 'rename'] as const
