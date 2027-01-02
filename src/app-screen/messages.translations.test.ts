import { describe, expect, it } from 'vitest'
import { translationProblems } from '@buildaharness/runtime/i18n'
import { english } from './messages'
import german from './messages.de.json'

// The notice* lines in German are wording the owner approved (2027-01-02); change them only with their yes.
describe('the German of the shared-app screen', () => {
  it('has every message, with its placeholders and plural forms, and nothing else', () => {
    expect(translationProblems(english, german, 'de')).toEqual([])
  })
})
