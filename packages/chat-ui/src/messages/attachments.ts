import { messages } from '@buildaharness/runtime/i18n'

/** The words of attached files. */
export const english = {
  attached: 'Attached files',
  longTitle: '{count} characters. Each question sends only the parts that match it.',
  length: { one: '{count} character', other: '{count} characters' },
  longNote: '(long: only matching parts are sent)',
  remove: 'Remove {name}',
  picture: 'Picture',
  pictureNamed: 'Picture: {name}',
}

export const t = messages('chat.attachments', english)
