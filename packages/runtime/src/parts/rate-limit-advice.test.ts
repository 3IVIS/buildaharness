import { modelHttpErrorMessage } from '../model-error'
import { failureTextWith } from './write-view'
import { prepareSummary } from './write-job-wording'

describe('a rate limit is not blamed on the key', () => {
  const busy = modelHttpErrorMessage(429)
  const hint = (): string => 'Check your key.'

  it('gets no advice to check the key, while another failure does', () => {
    expect(failureTextWith(hint, 'Resolving did not work', new Error(busy), 'openrouter')).not.toContain('Check your key')
    expect(failureTextWith(hint, 'Resolving did not work', new Error(modelHttpErrorMessage(500)), 'openrouter')).toContain('Check your key')
  })

  it('nor in the sentence about filling in the style sheet', () => {
    expect(prepareSummary({ filled: [], styleReason: busy, hadBrief: false, linksStatus: 'ok', linksAdded: 0, hadLinks: 0 })).not.toContain('Check your key')
  })
})
