import { messages } from './translate'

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

export const t = messages(english)
