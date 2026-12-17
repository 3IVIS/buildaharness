// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { extractAssetOnce, extractLibrariesOnce, seaCacheDir } from '../src/sea-cache.js'

const dirs: string[] = []
const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'bah-sea-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer

describe('unpacking what the standalone binary carries', () => {
  it('keeps the unpacked files under the home folder, one folder per version', () => {
    expect(seaCacheDir('0.1.0', '/home/x')).toBe('/home/x/.buildaharness/bah/sea-cache/0.1.0')
  })

  it('writes an asset once and never over an existing one, and can make it executable', () => {
    const dir = scratch()
    const first = extractAssetOnce(dir, 'app.mjs', () => bytes('one'))
    expect(readFileSync(first, 'utf8')).toBe('one')
    // a second launch reads nothing from the binary: the file is already there
    extractAssetOnce(dir, 'app.mjs', () => { throw new Error('should not be read again') })
    const tool = extractAssetOnce(dir, 'esbuild', () => bytes('#!/bin/sh'), 0o755)
    expect(statSync(tool).mode & 0o111).not.toBe(0)
    expect(existsSync(`${first}.${process.pid}.tmp`)).toBe(false)
  })

  it('unpacks the libraries once, with their folders, and marks them whole', () => {
    const dir = scratch()
    const zip = zipSync({ 'zod/package.json': new TextEncoder().encode('{"name":"zod"}'), '@buildaharness/runtime/dist/index.js': new TextEncoder().encode('export {}') })
    const target = extractLibrariesOnce(dir, () => zip.buffer as ArrayBuffer)
    expect(readFileSync(join(target, 'zod/package.json'), 'utf8')).toBe('{"name":"zod"}')
    expect(readFileSync(join(target, '@buildaharness/runtime/dist/index.js'), 'utf8')).toBe('export {}')
    expect(existsSync(join(dir, 'node_modules.done'))).toBe(true)
    extractLibrariesOnce(dir, () => { throw new Error('should not be read again') })
  })

  it('starts again from nothing when an earlier unpacking was cut short', () => {
    const dir = scratch()
    const half = join(dir, 'node_modules', 'stale')
    extractLibrariesOnce(scratch(), () => zipSync({ 'a/x.js': new Uint8Array([1]) }).buffer as ArrayBuffer)
    // a folder without the marker is a half-written one: it is removed before unpacking
    extractAssetOnce(join(dir, 'node_modules'), 'stale', () => bytes('x'))
    expect(existsSync(half)).toBe(true)
    const target = extractLibrariesOnce(dir, () => zipSync({ 'b/y.js': new Uint8Array([2]) }).buffer as ArrayBuffer)
    expect(existsSync(half)).toBe(false)
    expect(existsSync(join(target, 'b/y.js'))).toBe(true)
  })
})
