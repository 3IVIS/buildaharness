import { describe, it, expect } from 'vitest'
import { createMemoryArticleStore } from './article-service.js'
import { DEFAULT_WRITE_PERMISSIONS, WritePermissionsSchema, createWriteExtraFeatures, loadPermissions } from './write-permissions.js'

/** The reader as it was before the permissions went through the shared features part. */
async function legacyLoad(raw: unknown) {
  const parsed = WritePermissionsSchema.safeParse(raw)
  return parsed.success ? parsed.data : DEFAULT_WRITE_PERMISSIONS
}

const FIXTURES: unknown[] = [
  undefined, null, {}, 'text', 5, [],
  { captureChat: true, autoCheck: false },
  { captureChat: false, autoCheck: true },
  { captureChat: false, autoCheck: true, spendCapUsd: 3 },
  { captureChat: true, autoCheck: true, recheckBeforePublish: false, spendCapUsd: 0.000001 },
  { captureChat: 'yes' },
  { captureChat: 'yes', autoCheck: true },
  { captureChat: true, autoCheck: false, recheckBeforePublish: 'no' },
  { captureChat: true, autoCheck: false, spendCapUsd: -1 },
  { captureChat: true, autoCheck: false, spendCapUsd: 0 },
  { captureChat: true, autoCheck: false, spendCapUsd: '5' },
  { captureChat: true, autoCheck: false, recheckBeforePublish: true, extra: 'ignored' },
  { autoCheck: true },
]

describe('permissions read through the shared features part', () => {
  it.each(FIXTURES.map((f, i) => [i, f] as const))('fixture %i resolves to the same values as the old reader', async (_i, raw) => {
    const store = createMemoryArticleStore()
    if (raw !== undefined) await store.setSetting('writer:permissions', raw)
    expect(await loadPermissions(store)).toStrictEqual(await legacyLoad(raw))
  })

  it('the defaults are the old defaults, and the restore switch is off and lives under its own key', async () => {
    const store = createMemoryArticleStore()
    expect(await loadPermissions(store)).toStrictEqual({ captureChat: true, autoCheck: false, recheckBeforePublish: true })
    const x = createWriteExtraFeatures(store)
    expect(await x.on('restoreNeedsApproval')).toBe(false)
    await x.set('restoreNeedsApproval', 'on')
    expect(await store.getSetting('writer:permissions')).toBeUndefined()
    expect(await store.getSetting('writer:features')).toEqual({ restoreNeedsApproval: true })
  })
})
