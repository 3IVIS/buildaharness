/**
 * Puts a browser app in a language: which one (the person's saved choice, else the system's), fetching its translations,
 * and setting the page's language and reading direction. Every app on the shared parts uses this, so it follows one rule
 * and one saved choice.
 *
 * An app lists, per language, where the translations come from: its own, and those of each library whose words it shows,
 * e.g. `de: [() => import('./i18n/de.json'), () => import('@buildaharness/runtime/translations/de.json')]`.
 */
import { isLanguageCode, languageInfo, matchLanguage, setMessageLanguage, type LanguageCode, type MessageCatalog } from './i18n'

/** Every area's translated catalog, by area name. */
export type Translations = Record<string, MessageCatalog>

/** One source of translations, fetched only when its language is used. */
export type TranslationSource = () => Promise<{ default: unknown }>

/** 'auto' follows the system; a code is the person's own choice and wins over it. */
export type LanguageChoice = LanguageCode | 'auto'

export interface AppLanguageOptions {
  translations: Partial<Record<LanguageCode, readonly TranslationSource[]>>
  /** Translated but not yet read through by someone who speaks the language; a menu should say so. */
  beta?: readonly LanguageCode[]
}

export interface AppLanguage {
  /** The languages that can be chosen. */
  readonly available: readonly LanguageCode[]
  readonly beta: readonly LanguageCode[]
  choice(): LanguageChoice
  saveChoice(choice: LanguageChoice): void
  current(available?: readonly LanguageCode[]): LanguageCode
  /** Sets the page's language and reading direction, which styles, fonts and screen readers go by. */
  apply(language?: LanguageCode): void
  /**
   * Puts the page in its language before anything is drawn. Undefined when it is ready at once (English); otherwise the
   * wait for the translations. Ones that cannot be fetched leave the page in English.
   */
  load(language?: LanguageCode): Promise<void> | undefined
  /** `draw` once the page's language is ready: at once for English. */
  whenReady(draw: () => void): void
  /**
   * The locale dates and times are written in: the system's own where it is of the app's language (so "de-AT" or "en-GB"
   * keeps its habits), else the app's language.
   */
  dateLocale(language?: LanguageCode): string
}

const CHOICE_KEY = 'buildaharness:language'

/** Storage may be missing or blocked; the choice then lasts as long as the system says the same. */
const stored = {
  get: (): string | null => {
    try { return localStorage.getItem(CHOICE_KEY) } catch { return null }
  },
  set: (value: string | null): void => {
    try {
      if (value === null) localStorage.removeItem(CHOICE_KEY)
      else localStorage.setItem(CHOICE_KEY, value)
    } catch (error) {
      console.error('[could not keep the language choice]', error)
    }
  },
}

const systemLanguages = (): readonly string[] => navigator.languages ?? [navigator.language]

export function createAppLanguage({ translations, beta = [] }: AppLanguageOptions): AppLanguage {
  const available: readonly LanguageCode[] = ['en', ...(Object.keys(translations) as LanguageCode[])]
  const loaded: Partial<Record<LanguageCode, Translations>> = {}

  const choice = (): LanguageChoice => {
    const saved = stored.get()
    return isLanguageCode(saved) ? saved : 'auto'
  }
  const current = (among: readonly LanguageCode[] = available): LanguageCode => {
    const own = choice()
    return own !== 'auto' && among.includes(own) ? own : matchLanguage(systemLanguages(), among)
  }
  const apply = (language: LanguageCode = current()): void => {
    setMessageLanguage(language, loaded[language])
    document.documentElement.lang = language
    document.documentElement.dir = languageInfo(language).direction
  }
  const load = (language: LanguageCode = current()): Promise<void> | undefined => {
    const sources = translations[language]
    if (!sources || loaded[language]) return void apply(language)
    return Promise.all(sources.map((fetch) => fetch())).then(
      (modules) => {
        const all: Translations = {}
        // an area may come from more than one source, so its messages are merged
        for (const module of modules) for (const [area, messages] of Object.entries(module.default as Translations)) all[area] = { ...all[area], ...messages }
        loaded[language] = all
        apply(language)
      },
      (error: unknown) => {
        console.error('[could not load the translation]', error)
        apply('en')
      },
    )
  }

  return {
    available,
    beta,
    choice,
    current,
    apply,
    load,
    saveChoice: (chosen) => {
      stored.set(chosen === 'auto' ? null : chosen)
      apply()
    },
    whenReady: (draw) => {
      const waiting = load()
      if (waiting) void waiting.then(draw)
      else draw()
    },
    dateLocale: (language = current()) => systemLanguages().find((tag) => tag.toLowerCase().split(/[-_]/)[0] === language) ?? language,
  }
}
