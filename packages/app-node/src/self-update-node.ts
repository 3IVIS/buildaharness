/**
 * The Node side of the shared self-update (`runUpdate`, `checkForUpdate` in `@buildaharness/runtime`): the file port
 * (streamed download with a hash, hash of the file on disk, atomic replace with rollback), the cache file, and the
 * clean-up of leftovers. The decisions are in the runtime part; this file only touches the machine.
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, chmodSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { assertHttps, parseUpdateCache, UPDATE_DOWNLOAD_TIMEOUT_MS, type UpdateCacheStore, type UpdateFiles } from '@buildaharness/runtime'

/**
 * Replaces the binary at `execPath` with the already-verified file at `newFile` (same directory).
 * Unix: `rename` over the running binary (POSIX lets a still-open inode be replaced). Windows cannot overwrite a running
 * exe, so the current one is renamed aside to `.old` first (cleaned up on the next launch by `cleanupStaleUpdateFiles`),
 * rolling back if the second rename fails.
 */
export function replaceBinary(execPath: string, newFile: string, platform: string = process.platform): void {
  if (platform === 'win32') {
    const aside = `${execPath}.old`
    rmSync(aside, { force: true })
    renameSync(execPath, aside)
    try {
      renameSync(newFile, execPath)
    } catch (err) {
      renameSync(aside, execPath)
      throw err
    }
    return
  }
  chmodSync(newFile, 0o755)
  renameSync(newFile, execPath)
}

/** Removes leftovers of a previous update (the Windows `.old` copy, an interrupted temp download). Never throws. */
export function cleanupStaleUpdateFiles(execPath: string = process.execPath): void {
  for (const stale of [`${execPath}.old`, `${execPath}.update.tmp`]) {
    try {
      if (existsSync(stale)) rmSync(stale, { force: true })
    } catch {
      // Still locked (the previous process has not fully exited): the next launch retries.
    }
  }
}

/** Streams `url` to `dest`, returning the lowercase hex sha256 of exactly the bytes written. */
async function downloadTo(fetchFn: typeof fetch, url: string, dest: string, allowInsecureHttp = false): Promise<string> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(UPDATE_DOWNLOAD_TIMEOUT_MS), redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status} for ${url}`)
  // fetch follows redirects, and the HTTPS check before the call only saw the first URL: refuse a response that ended
  // up served over plain http (a downgrade redirect).
  if (res.url) assertHttps(res.url, allowInsecureHttp)
  const hash = createHash('sha256')
  // Start from nothing and refuse to write through anything already at the path (a planted symlink, or another update
  // mid-download): 'wx' fails instead of following or sharing it.
  rmSync(dest, { force: true })
  await pipeline(
    Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        hash.update(chunk)
        yield chunk
      }
    },
    createWriteStream(dest, { flags: 'wx' }),
  )
  return hash.digest('hex')
}

/** sha256 of the file as it is on disk right now: what `replaceBinary` will actually install, not what the stream carried. */
async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export function createNodeUpdateFiles(): UpdateFiles {
  return {
    download: downloadTo,
    sha256OfFile,
    remove: (path) => rmSync(path, { force: true }),
    makeDir: (dir) => { mkdirSync(dir, { recursive: true }) },
    replace: replaceBinary,
    dirname,
  }
}

/** The throttle cache as `<dataDir>/<fileName>` (`update-check.json`). */
export function createFileUpdateCache(dataDir: string, fileName = 'update-check.json'): UpdateCacheStore {
  const path = join(dataDir, fileName)
  return {
    read: () => {
      try {
        return parseUpdateCache(readFileSync(path, 'utf8'))
      } catch {
        return null
      }
    },
    write: (cache) => {
      try {
        mkdirSync(dataDir, { recursive: true })
        writeFileSync(path, JSON.stringify(cache))
      } catch {
        // A read-only home dir just means the check is not throttled: never worth failing a session over.
      }
    },
  }
}
