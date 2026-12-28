import { describe, it, expect, afterEach } from 'vitest'
import { createSampleServices } from './sample-services'
import { SAMPLE_ARTICLE_ID } from './sample-article'
import { indexedDbArticleStore } from './write-services'

// A test browser has no IndexedDB, so the workspace is the adapter's in-memory stand-in, which every instance here shares.
afterEach(async () => { await indexedDbArticleStore().clearAll!() })

describe('a visitor\'s own article, made without a key', () => {
  it('is there after leaving the sample for key setup and coming back', async () => {
    const first = await createSampleServices()
    const id = await first.service.create('Mine', '# Mine\n\nMy own words.')
    await first.port.setActive(id)
    const again = await createSampleServices()
    expect((await again.service.list()).map((a) => a.title)).toContain('Mine')
    expect((await again.service.get(id)).markdown).toContain('My own words.')
    expect(await again.port.getActive()).toBe(id)
  })

  it('is in the workspace a key opens, and nothing of the sample is', async () => {
    const s = await createSampleServices()
    const id = await s.service.create('Mine', 'My own words.')
    await s.service.updateText(SAMPLE_ARTICLE_ID, 'A hand edit to the sample.', { analyze: false })
    await s.port.setActive(SAMPLE_ARTICLE_ID)
    await s.models.setChat('some-model')
    const workspace = indexedDbArticleStore()
    expect((await workspace.list()).map((a) => a.id)).toEqual([id])
    expect(await workspace.load(SAMPLE_ARTICLE_ID)).toBeUndefined()
    expect(await workspace.getSetting('chat-lines')).toBeUndefined()
    expect(await workspace.getSetting('writer:model-chat')).toBeUndefined()
    expect(await workspace.getSetting('writer:active-article')).not.toBe(SAMPLE_ARTICLE_ID)
  })

  it('goes when all data is deleted from the sample', async () => {
    const s = await createSampleServices()
    await s.service.create('Mine', 'My own words.')
    await s.deleteAllData()
    expect(await indexedDbArticleStore().list()).toEqual([])
  })
})
