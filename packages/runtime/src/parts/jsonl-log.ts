// An append-only log of events, one JSON object per line, in a file only its owner can read. The log is plain content (not scrubbed), so a
// caller turns it on deliberately. Writing is the app's file port; this adds the shape of a line, the owner-only permissions (also for a
// file left by an older version) and the rule that a logging problem never reaches what is being logged.

export interface JsonlLogFiles {
  /** Creates the folder of the log (and its parents) readable by its owner only. */
  makePrivateFolder(path: string): void
  /** Appends text to the file, creating it readable by its owner only. */
  append(path: string, text: string): void
  /** Makes an existing file readable by its owner only. */
  restrict(path: string): void
}

export interface LoggedEvent {
  sessionId: string
  kind: string
  content: string
}

/** The folder part of a path, either separator; '.' when there is none. */
function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut < 0 ? '.' : cut === 0 ? path.slice(0, 1) : path.slice(0, cut)
}

/**
 * A function that appends `{at, sessionId, kind, content}` lines to `filePath`. It never throws: a failure goes to `onError` (default none).
 * The folder is made and the file restricted once, on the first line that is written.
 */
export function createJsonlLogger(files: JsonlLogFiles, filePath: string, options: { now?: () => Date; onError?: (err: unknown) => void } = {}): (entry: LoggedEvent) => void {
  const now = options.now ?? (() => new Date())
  let ready = false
  return (entry) => {
    try {
      if (!ready) files.makePrivateFolder(folderOf(filePath))
      files.append(filePath, JSON.stringify({ at: now().toISOString(), sessionId: entry.sessionId, kind: entry.kind, content: entry.content }) + '\n')
      if (!ready) {
        // A file created with the mode is private already; one left over from an older version may be readable by others.
        try { files.restrict(filePath) } catch { /* not ours to change; the entry is written */ }
        ready = true
      }
    } catch (err) {
      options.onError?.(err)
    }
  }
}
