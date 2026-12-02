import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasConsented, recordConsent } from '@buildaharness/runtime'
import { fileConsentStore } from './consent-store.js'

describe('fileConsentStore', () => {
  it('writes {version, acceptedAt} and reads the version back, making the folder', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'consent-')), 'sub', 'terms.json')
    const store = fileConsentStore(path)
    expect(hasConsented(store, 'v1')).toBe(false)
    recordConsent(store, 'v1', () => new Date('2026-01-01T00:00:00Z'))
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 'v1', acceptedAt: '2026-01-01T00:00:00.000Z' })
    expect(hasConsented(store, 'v1')).toBe(true)
    expect(hasConsented(store, 'v2')).toBe(false)
  })
  it('reads a garbled or versionless file as not accepted', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'consent-')), 'terms.json')
    writeFileSync(path, 'garbage')
    expect(fileConsentStore(path).read()).toBeUndefined()
    writeFileSync(path, '{"version":3}')
    expect(fileConsentStore(path).read()).toBeUndefined()
  })
})
