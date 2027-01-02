import { isLanguageCode, languageInfo, matchLanguage, setMessageLanguage, type LanguageCode } from '@buildaharness/runtime/i18n'
import { safeStorage } from './safe-storage'

/** The languages this app has a catalog for. A language is added here together with its catalog. */
export const AVAILABLE_LANGUAGES: readonly LanguageCode[] = ['en']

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
  setMessageLanguage(language)
  document.documentElement.lang = language
  document.documentElement.dir = languageInfo(language).direction
}

export function saveLanguageChoice(choice: LanguageChoice): void {
  if (choice === 'auto') safeStorage.removeItem(CHOICE_KEY)
  else safeStorage.setItem(CHOICE_KEY, choice)
  applyLanguage()
}
