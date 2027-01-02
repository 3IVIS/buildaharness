import { messages } from '@buildaharness/runtime/i18n'

/** The words around the desktop app's terms dialog. The terms themselves stay in English. */
export const english = {
  welcome: 'Welcome to Aielia',
  terms: 'Terms of Use',
  privacy: 'Privacy Policy',
  agree: 'Agree and continue',
  reread: 'You can reread these any time at myaielia.com.',
}

export const t = messages('chat.terms', english)
