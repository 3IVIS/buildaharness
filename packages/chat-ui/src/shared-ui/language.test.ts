import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyLanguage, currentLanguage, dateLocale, languageChoice, saveLanguageChoice, withLanguage } from './language'

const system = (...languages: string[]) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  document.documentElement.lang = 'en'
  document.documentElement.removeAttribute('dir')
})

describe('the app language', () => {
  it('follows the system among the languages the app has', () => {
    system('de-DE', 'en')
    expect(currentLanguage(['en', 'de'])).toBe('de')
    expect(currentLanguage()).toBe('de') // what the app ships
    system('nl-NL')
    expect(currentLanguage()).toBe('en')
  })
  it("keeps the person's own choice over the system's, until they choose automatic again", () => {
    system('de-DE')
    saveLanguageChoice('fr')
    expect(languageChoice()).toBe('fr')
    expect(currentLanguage(['en', 'de', 'fr'])).toBe('fr')
    saveLanguageChoice('auto')
    expect(currentLanguage(['en', 'de', 'fr'])).toBe('de')
  })
  it('ignores a saved value that names no language', () => {
    localStorage.setItem('buildaharness:language', 'tlh')
    expect(languageChoice()).toBe('auto')
  })
  it("writes dates the system's way only where the system speaks the app's language", () => {
    system('de-AT', 'en-GB')
    expect(dateLocale('de')).toBe('de-AT')
    expect(dateLocale('en')).toBe('en-GB')
    expect(dateLocale('fr')).toBe('fr')
  })
  it('draws at once when no translation has to be fetched', () => {
    let drawn = false
    withLanguage(() => { drawn = true })
    expect(drawn).toBe(true)
  })
  it('sets the page language and direction', () => {
    applyLanguage('ar')
    expect([document.documentElement.lang, document.documentElement.dir]).toEqual(['ar', 'rtl'])
  })
})
