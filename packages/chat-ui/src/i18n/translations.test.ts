import { describe, expect, it } from 'vitest'
import { englishCatalogs, translationProblems } from '@buildaharness/runtime/i18n'
import type { LanguageCode } from '@buildaharness/runtime/i18n'
import { TRANSLATIONS, type Translations } from '../shared-ui/language'

// Everything that declares messages, so that its English catalog is registered before the comparison.
import.meta.glob('../messages/*.ts', { eager: true })
await import('@buildaharness/aielia')
await import('@buildaharness/runtime')
await import('@buildaharness/runtime/mail')
await import('@buildaharness/runtime/web')

// The libraries check their own translations; this checks that what the app loads covers everything it shows.
describe.each(Object.entries(TRANSLATIONS))('the %s translation the app loads', (language, sources) => {
  it('has every message, with its placeholders and plural forms, and nothing else', async () => {
    const translation: Translations = {}
    for (const source of sources) {
      for (const [area, messages] of Object.entries((await source()).default as Translations)) translation[area] = { ...translation[area], ...messages }
    }
    const english = englishCatalogs()
    const problems = Object.entries(english).flatMap(([area, source]) =>
      translationProblems(source, translation[area] ?? {}, language as LanguageCode).map((p) => `${area} ${p}`),
    )
    const unknown = Object.keys(translation).filter((area) => !(area in english))
    expect([...problems, ...unknown]).toEqual([])
  })
})
