import { createAppLanguage, type TranslationSource } from '@buildaharness/runtime/i18n-browser'
import type { LanguageCode } from '@buildaharness/runtime/i18n'

export type { LanguageChoice, Translations } from '@buildaharness/runtime/i18n-browser'

/**
 * What these apps ship per language: their own words, and the words of the libraries they are built on, which each
 * library keeps itself. A language is added here.
 */
export const TRANSLATIONS: Partial<Record<LanguageCode, readonly TranslationSource[]>> = {
  de: [() => import('../i18n/de'), () => import('@buildaharness/runtime/translations/de.json'), () => import('@buildaharness/aielia/translations/de.json')],
  es: [() => import('../i18n/es'), () => import('@buildaharness/runtime/translations/es.json'), () => import('@buildaharness/aielia/translations/es.json')],
  fr: [() => import('../i18n/fr'), () => import('@buildaharness/runtime/translations/fr.json'), () => import('@buildaharness/aielia/translations/fr.json')],
}

const app = createAppLanguage({ translations: TRANSLATIONS, beta: ['de', 'es', 'fr'] })

/** The languages that can be chosen. */
export const AVAILABLE_LANGUAGES = app.available
export const BETA_LANGUAGES = app.beta
export const languageChoice = app.choice
export const saveLanguageChoice = app.saveChoice
export const currentLanguage = app.current
export const applyLanguage = app.apply
export const loadLanguage = app.load
export const withLanguage = app.whenReady
export const dateLocale = app.dateLocale
