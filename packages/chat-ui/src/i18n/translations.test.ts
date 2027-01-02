import { describe, expect, it } from 'vitest'
import { englishCatalogs, translationProblems } from '@buildaharness/runtime/i18n'
import { TRANSLATIONS } from '../shared-ui/language'

// Everything that declares messages, so that its English catalog is registered before the comparison.
import.meta.glob('../messages/*.ts', { eager: true })
await import('@buildaharness/aielia')
await import('@buildaharness/runtime')
await import('@buildaharness/runtime/mail')
await import('@buildaharness/runtime/web')

describe.each(Object.entries(TRANSLATIONS))('the %s translation', (language, load) => {
  it('has every message, with its placeholders and plural forms, and nothing else', async () => {
    const translation = (await load()).default
    const english = englishCatalogs()
    const problems = Object.entries(english).flatMap(([area, source]) =>
      translationProblems(source, translation[area] ?? {}, language as keyof typeof TRANSLATIONS & string).map((p) => `${area} ${p}`),
    )
    const unknown = Object.keys(translation).filter((area) => !(area in english))
    expect([...problems, ...unknown]).toEqual([])
  })
})
