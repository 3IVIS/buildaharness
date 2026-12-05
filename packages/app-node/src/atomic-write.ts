import { writeFile, rename, mkdir } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { dirname } from 'node:path'

/**
 * Writes `text` to `path` through a temp file in the same folder and a rename, so a crash mid-write never leaves half a file.
 * The folder is made owner-only when it is new, and the file is owner-only (0600): the temp file is new each time, so the mode
 * always applies and the rename carries it over an older, possibly world-readable, file.
 */
export async function writeFileAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tempPath = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  await writeFile(tempPath, text, { encoding: 'utf-8', mode: 0o600 })
  await rename(tempPath, path)
}
