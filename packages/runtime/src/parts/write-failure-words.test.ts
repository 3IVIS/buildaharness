import { describe, it, expect } from 'vitest'
import { SpendCapReachedError } from '../spend'
import { checkedReport, countReport } from './resolve-flow'
import { createArticleFlow, renameArticleFlow } from './write-article-actions'
import { exportArticleFlow } from './write-article-jobs'
import { failureTextWith } from './write-view'
import { unansweredReply } from './write-connection'

describe('what Write says when nothing happened', () => {
  it('reports nothing for a run over nothing', () => {
    expect(checkedReport('checkable', 0, 0).note).toBe('')
    expect(countReport('stale', 0, 'dismissed').note).toBe('')
    expect(checkedReport('checkable', 0, 2).note).toBe('0 of 2 checked.')
  })

  it('says an empty name was not used, and stays quiet on Cancel', async () => {
    for (const [answer, said] of [['  ', 1], [undefined, 0]] as const) {
      const lines: string[] = []
      const ports = { sayInChat: (t: string) => { lines.push(t) }, askName: async () => answer, run: async () => { throw new Error('ran') }, refreshList: async () => undefined, reload: async () => undefined }
      await createArticleFlow({ ...ports, service: { create: async () => 'x' }, select: async () => undefined })
      await renameArticleFlow({ ...ports, activeId: 'a', currentName: () => 'A', service: { rename: async () => undefined } })
      expect(lines).toHaveLength(said * 2)
    }
  })

  it('says a cancelled save dialog saved nothing', async () => {
    const lines: string[] = []
    let after = false
    await exportArticleFlow({
      activeId: 'a', format: 'markdown', sayInChat: (t) => { lines.push(t) }, run: (_l, work) => work(), meta: () => ({ title: 'T' }),
      service: { exportArticle: async () => ({}), get: async () => ({ markdown: '# T' }) },
      saveFile: async () => false, download: () => undefined, after: async () => { after = true },
    })
    expect(lines).toEqual(['The export was cancelled, so no file was saved.'])
    expect(after).toBe(false)
  })

  it('shows a cap under a cent as it is, with no advice about the key after it', () => {
    const err = new SpendCapReachedError(0.001, 0.008)
    expect(err.message).toContain('cap of $0.001 has been reached ($0.008 spent)')
    const hint = () => 'Check your key.'
    expect(failureTextWith(hint, 'The check could not finish', err, 'anthropic')).not.toContain('Check your key')
    expect(unansweredReply({ modelError: err.message, hint: 'Check your key.' })).not.toContain('Check your key')
  })
})
