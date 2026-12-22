// Unpacking what the standalone binary carries, once per version: the app bundle, esbuild's native binary and the libraries the generated
// apps import (a minimal node_modules). Written to a temporary name and renamed, so a crash or a second launch never sees a half-written
// file. No `node:sea` and no `import.meta` here: this is bundled into the CommonJS bootstrap. (Same idea as packages/aielia/src/sea-cache.ts.)
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'

export function seaCacheDir(version: string, home: string = homedir()): string {
  return join(home, '.buildaharness', 'bah', 'sea-cache', version)
}

/** Writes the bytes to `<dir>/<fileName>` unless it exists; returns the path. `mode` is set for an executable. */
export function extractAssetOnce(dir: string, fileName: string, read: () => ArrayBuffer, mode?: number): string {
  const target = join(dir, fileName)
  if (existsSync(target)) return target
  mkdirSync(dir, { recursive: true })
  const tmp = `${target}.${process.pid}.tmp`
  writeFileSync(tmp, new Uint8Array(read()))
  if (mode !== undefined) chmodSync(tmp, mode)
  renameSync(tmp, target)
  return target
}

/** Unzips the libraries into `<dir>/node_modules` once (a marker file says it is whole). Returns that folder. */
export function extractLibrariesOnce(dir: string, read: () => ArrayBuffer): string {
  const target = join(dir, 'node_modules')
  const done = join(dir, 'node_modules.done')
  if (existsSync(done)) return target
  rmSync(target, { recursive: true, force: true })
  const files = unzipSync(new Uint8Array(read()))
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith('/')) continue
    const to = join(target, path)
    mkdirSync(join(to, '..'), { recursive: true })
    writeFileSync(to, bytes)
  }
  writeFileSync(done, '')
  return target
}
