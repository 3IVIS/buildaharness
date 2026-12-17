import { describe, expect, it } from 'vitest'
import { checkBahVersion } from './check-bah-version-sync.mjs'

const pkg = (v) => JSON.stringify({ version: v })
const src = (v) => `export const BAH_VERSION = '${v}'\n`

describe('check-bah-version-sync', () => {
  it('passes when the source, the package and the tag agree', () => {
    expect(checkBahVersion({ pkgText: pkg('0.1.0'), srcText: src('0.1.0'), tag: 'bah-v0.1.0' }).ok).toBe(true)
    expect(checkBahVersion({ pkgText: pkg('0.1.0'), srcText: src('0.1.0') }).ok).toBe(true)
  })
  it('fails when they differ, and says which', () => {
    expect(checkBahVersion({ pkgText: pkg('0.1.1'), srcText: src('0.1.0') }).message).toContain('update version.ts')
    expect(checkBahVersion({ pkgText: pkg('0.1.0'), srcText: src('0.1.0'), tag: 'bah-v0.2.0' }).message).toContain('does not match')
    expect(checkBahVersion({ pkgText: pkg('0.1.0'), srcText: src('0.1.0'), tag: 'aielia-v0.1.0' }).ok).toBe(false)
    expect(checkBahVersion({ pkgText: pkg('0.1.0'), srcText: 'nothing' }).ok).toBe(false)
  })
})
