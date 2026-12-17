#!/usr/bin/env node
/**
 * Verifies packages/bah/src/version.ts's BAH_VERSION matches packages/bah/package.json's version, and (with --tag bah-vX.Y.Z)
 * that both match the release tag. version.ts is checked in because a standalone binary has no package.json to read.
 *
 * Run: node scripts/check-bah-version-sync.mjs [--tag bah-v0.1.0]
 */
import { readFileSync } from 'node:fs'

export function checkBahVersion({ pkgText, srcText, tag }) {
  const pkg = JSON.parse(pkgText).version
  const m = srcText.match(/export const BAH_VERSION\s*=\s*['"]([^'"]+)['"]/)
  if (!m) return { ok: false, message: 'could not find BAH_VERSION in packages/bah/src/version.ts' }
  if (m[1] !== pkg) return { ok: false, message: `BAH_VERSION (${m[1]}) != packages/bah/package.json version (${pkg}) — update version.ts` }
  if (tag !== undefined) {
    if (!tag.startsWith('bah-v')) return { ok: false, message: `the tag "${tag}" does not start with bah-v` }
    if (tag.slice('bah-v'.length) !== pkg) return { ok: false, message: `the tag (${tag}) does not match the package version (${pkg})` }
  }
  return { ok: true, message: `OK (${pkg})` }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const i = process.argv.indexOf('--tag')
  const r = checkBahVersion({
    pkgText: readFileSync('packages/bah/package.json', 'utf8'),
    srcText: readFileSync('packages/bah/src/version.ts', 'utf8'),
    ...(i !== -1 ? { tag: process.argv[i + 1] } : {}),
  })
  console[r.ok ? 'log' : 'error'](`check-bah-version-sync: ${r.message}`)
  process.exit(r.ok ? 0 : 1)
}
