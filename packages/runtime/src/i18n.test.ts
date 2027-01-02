import { describe, expect, it } from 'vitest'
import { createTranslator, LANGUAGES, englishCatalogs, matchLanguage, messages, setMessageLanguage, translationProblems, type LanguageCode, type Translation } from './i18n'

const en = {
  greeting: 'Hello {name}',
  files: { one: '{count} file', other: '{count} files' },
}
const de: Translation<typeof en> = {
  greeting: 'Hallo {name}',
  files: { one: '{count} Datei', other: '{count} Dateien' },
}
const all = LANGUAGES.map((l) => l.code)

describe('matchLanguage', () => {
  it('takes the first preference there is a catalog for, ignoring the region', () => {
    expect(matchLanguage(['nl-NL', 'de-AT', 'fr'], all)).toBe('de')
    expect(matchLanguage(['pt_PT'], all)).toBe('pt')
  })
  it('falls back to English', () => {
    expect(matchLanguage(['de-DE'], ['en'])).toBe('en')
    expect(matchLanguage([], all)).toBe('en')
  })
  it('does not give Traditional Chinese readers Simplified Chinese', () => {
    for (const tag of ['zh-TW', 'zh-HK', 'zh-Hant', 'zh-Hant-CN']) expect(matchLanguage([tag], all)).toBe('en')
    for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans-HK']) expect(matchLanguage([tag], all)).toBe('zh')
    expect(matchLanguage(['zh-TW', 'ja'], all)).toBe('ja')
  })
})

describe('createTranslator', () => {
  it('fills placeholders and picks the plural form of the language', () => {
    const t = createTranslator(en, 'de', de)
    expect(t('greeting', { name: 'Ana' })).toBe('Hallo Ana')
    expect(t('files', { count: 1 })).toBe('1 Datei')
    expect(t('files', { count: 1200 })).toBe('1.200 Dateien')
  })
  it('uses the Russian forms', () => {
    const ru: Translation<typeof en> = { greeting: 'Привет, {name}', files: { one: '{count} файл', few: '{count} файла', many: '{count} файлов', other: '{count} файла' } }
    const t = createTranslator(en, 'ru', ru)
    expect([1, 2, 5, 21].map((count) => t('files', { count }))).toEqual(['1 файл', '2 файла', '5 файлов', '21 файл'])
  })
  it('reads English without a translation and leaves an unfilled placeholder visible', () => {
    expect(createTranslator(en, 'en')('greeting')).toBe('Hello {name}')
  })
})

describe('translationProblems', () => {
  const problems = (translation: Record<string, string | { other: string }>, language: LanguageCode = 'de') => translationProblems(en, translation, language)
  it('passes a complete translation', () => expect(problems(de)).toEqual([]))
  it('names what is wrong', () => {
    expect(problems({ greeting: 'Hallo', extra: 'x' })).toEqual(['greeting: placeholders {} instead of {name}', 'files: missing', 'extra: not in the English catalog'])
    expect(problems({ greeting: ' {name}', files: '{count}' })).toEqual(['files: should have plural forms'])
  })
  it('asks for every plural form of the language', () => {
    expect(problems({ greeting: '{name}', files: { other: '{count}' } }, 'ar').sort()).toEqual(['few', 'many', 'one', 'two', 'zero'].map((f) => `files: no "${f}" form`))
  })
})

describe('messages', () => {
  it('follows the language in use, reading English for an area without a translation', () => {
    const t = messages('greet', en)
    const other = messages('other', en)
    expect(t('greeting', { name: 'Ana' })).toBe('Hello Ana')
    expect(englishCatalogs().greet).toBe(en)
    setMessageLanguage('de', { greet: de })
    try {
      expect(t('greeting', { name: 'Ana' })).toBe('Hallo Ana')
      expect(other('greeting', { name: 'Ana' })).toBe('Hello Ana')
    } finally {
      setMessageLanguage('en')
    }
    expect(t('greeting', { name: 'Ana' })).toBe('Hello Ana')
  })
})
