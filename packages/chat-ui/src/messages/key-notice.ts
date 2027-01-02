import { messages } from '@buildaharness/runtime/i18n'

/** The words of the no-key notice. */
export const english = {
  title: 'Bring your own AI key to chat.',
  body: 'Aielia has no account of its own. Add a key from Anthropic, OpenAI, DeepSeek or OpenRouter to start; it stays in this browser.',
  guide: 'New to this? Step-by-step OpenRouter guide',
  sample: 'See a sample first',
  addKey: 'Add your key',
}

export const t = messages('chat.key-notice', english)
