import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { createMemoryArticleStore } from './article-service.js'
import { DEFAULT_WRITE_PERMISSIONS, WritePermissionsSchema, createWriteExtraFeatures, createWritePermissionFeatures, loadPermissions, savePermissions } from './write-permissions.js'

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

  it('the shared features object reads and writes the same stored key, leaving other fields alone', async () => {
    const store = createMemoryArticleStore()
    await savePermissions(store, { captureChat: false, autoCheck: true, recheckBeforePublish: false, spendCapUsd: 2 })
    const f = createWritePermissionFeatures(store)
    expect(await f.on('captureChat')).toBe(false)
    expect(await f.budget('spendCapUsd')).toBe(2)
    expect((await f.set('autoCheck', 'off')).ok).toBe(true)
    expect(await loadPermissions(store)).toEqual({ captureChat: false, autoCheck: false, recheckBeforePublish: false, spendCapUsd: 2 })
    expect(z.object({}).passthrough().parse(await store.getSetting('writer:permissions'))).toMatchObject({ spendCapUsd: 2 })
  })

  it('the defaults are the old defaults, and the restore switch is off and lives under its own key', async () => {
    const store = createMemoryArticleStore()
    const f = createWritePermissionFeatures(store)
    expect(await f.on('captureChat')).toBe(true)
    expect(await f.on('autoCheck')).toBe(false)
    expect(await f.on('recheckBeforePublish')).toBe(true)
    expect(await f.budget('spendCapUsd')).toBe(0)
    const x = createWriteExtraFeatures(store)
    expect(await x.on('restoreNeedsApproval')).toBe(false)
    await x.set('restoreNeedsApproval', 'on')
    expect(await store.getSetting('writer:permissions')).toBeUndefined()
    expect(await store.getSetting('writer:features')).toEqual({ restoreNeedsApproval: true })
  })
})
