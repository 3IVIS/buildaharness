// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_REQUEST_TIMEOUT_MS, DEFAULT_RUN_LIMIT, DEFAULT_SHUTDOWN_GRACE_MS, readSettings } from './config'

describe('the settings of the environment', () => {
  it('has the documented defaults when nothing is set', () => {
    expect(readSettings({})).toEqual({ experienceStore: 'file', databaseUrl: undefined, maxRuns: DEFAULT_RUN_LIMIT, requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS, shutdownGraceMs: DEFAULT_SHUTDOWN_GRACE_MS })
    expect(DEFAULT_RUN_LIMIT).toBe(1000)
    expect(readSettings({ NODE_SERVICE_RUN_LIMIT: '  ' }).maxRuns).toBe(1000)
  })

  it('reads NODE_SERVICE_RUN_LIMIT and the other knobs', () => {
    expect(readSettings({ NODE_SERVICE_RUN_LIMIT: '25', NODE_SERVICE_REQUEST_TIMEOUT_MS: '0', NODE_SERVICE_SHUTDOWN_GRACE_MS: '500' })).toMatchObject({ maxRuns: 25, requestTimeoutMs: 0, shutdownGraceMs: 500 })
  })

  it.each(['0', '-3', '1O00', '2.5', 'many'])('refuses a run limit of %s instead of falling back to the default', (value) => {
    expect(() => readSettings({ NODE_SERVICE_RUN_LIMIT: value })).toThrow(/NODE_SERVICE_RUN_LIMIT/)
  })
})
