import { createTranslator, type LanguageCode, type MessageCatalog, type Translator } from '@buildaharness/runtime/i18n'
import { currentLanguage } from '../shared-ui/language'

/**
 * `t` for one area's English catalog, in the language in use when it is called. Call it while drawing, not while a module
 * loads. Translations are passed in here as they are added.
 */
export function messages<Source extends MessageCatalog>(english: Source): Translator<Source> {
  let made: { language: LanguageCode; t: Translator<Source> } | undefined
  return (key, params) => {
    const language = currentLanguage()
    if (made?.language !== language) made = { language, t: createTranslator(english, language) }
    return made.t(key, params)
  }
}
