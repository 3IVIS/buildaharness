import { isLanguageCode, languageInfo, matchLanguage, setMessageLanguage, type LanguageCode, type MessageCatalog } from '@buildaharness/runtime/i18n'
import { safeStorage } from './safe-storage'

/** Every area's translated catalog, by area name. */
export type Translations = Record<string, MessageCatalog>

/** The translations the app ships, each fetched only when its language is used. A language is added here with its catalogs. */
export const TRANSLATIONS: Partial<Record<LanguageCode, () => Promise<{ default: Translations }>>> = {
  de: () => import('../i18n/de'),
  es: () => import('../i18n/es'),
}

/** Translated by machine and not yet read through by someone who speaks the language; the menu says so. */
export const BETA_LANGUAGES: readonly LanguageCode[] = ['de', 'es']

/** The languages that can be chosen. */
export const AVAILABLE_LANGUAGES: readonly LanguageCode[] = ['en', ...(Object.keys(TRANSLATIONS) as LanguageCode[])]

const loaded: Partial<Record<LanguageCode, Translations>> = {}

const CHOICE_KEY = 'buildaharness:language'

/** 'auto' follows the system; a code is the person's own choice and wins over it. */
export type LanguageChoice = LanguageCode | 'auto'

export function languageChoice(): LanguageChoice {
  const saved = safeStorage.getItem(CHOICE_KEY)
  return isLanguageCode(saved) ? saved : 'auto'
}

export function currentLanguage(available: readonly LanguageCode[] = AVAILABLE_LANGUAGES): LanguageCode {
  const choice = languageChoice()
  if (choice !== 'auto' && available.includes(choice)) return choice
  return matchLanguage(navigator.languages ?? [navigator.language], available)
}

/** Sets the page's language and reading direction, which styles, fonts and screen readers go by. */
export function applyLanguage(language: LanguageCode = currentLanguage()): void {
  setMessageLanguage(language, loaded[language])
  document.documentElement.lang = language
  document.documentElement.dir = languageInfo(language).direction
}

/**
 * Puts the page in its language before anything is drawn. Undefined when it is ready at once (English); otherwise the
 * wait for the translation. One that cannot be fetched leaves the page in English.
 */
export function loadLanguage(language: LanguageCode = currentLanguage()): Promise<void> | undefined {
  const fetch = TRANSLATIONS[language]
  if (!fetch || loaded[language]) return void applyLanguage(language)
  return fetch().then(
    (module) => { loaded[language] = module.default; applyLanguage(language) },
    (error: unknown) => { console.error('[could not load the translation]', error); applyLanguage('en') },
  )
}

/** `draw` once the page's language is ready: at once for English. */
export function withLanguage(draw: () => void): void {
  const waiting = loadLanguage()
  if (waiting) void waiting.then(draw)
  else draw()
}

/**
 * The locale dates and times are written in: the system's own where it is of the app's language (so "de-AT" or "en-GB"
 * keeps its habits), else the app's language.
 */
export function dateLocale(language: LanguageCode = currentLanguage()): string {
  const own = (navigator.languages ?? [navigator.language]).find((tag) => tag.toLowerCase().split(/[-_]/)[0] === language)
  return own ?? language
}

export function saveLanguageChoice(choice: LanguageChoice): void {
  if (choice === 'auto') safeStorage.removeItem(CHOICE_KEY)
  else safeStorage.setItem(CHOICE_KEY, choice)
  applyLanguage()
}
