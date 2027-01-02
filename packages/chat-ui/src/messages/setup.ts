import { messages } from '@buildaharness/runtime/i18n'

/** The words of the first-launch setup. */
export const english = {
  openInBrowser: 'Open {address} in your web browser',
  copyLink: 'Copy link',
  copied: 'copied!',
  saveFailed: 'Something went wrong saving your settings. Please try again.',
  noAnswer: 'No answer from that address. Check that the server is running and allows this page, or type the model name.',
  back: 'Back',
  connectProvider: 'Connect {provider}',
  noAccount: 'Don’t have an account yet? No problem — here’s how to get a key:',
  everyStep: 'Want every step spelled out, with the spending limit? See the step-by-step guide:',
  keyNoteDesktop: 'An API key is like a password that lets Aielia use your {provider} account. It is stored in your computer’s secure keychain and is only ever sent to {provider}.',
  keyNoteBrowser: 'An API key is like a password that lets Aielia use your {provider} account. It is stored only in this browser, on this device and is only ever sent to {provider}.',
  apiKey: 'API key',
  hide: 'Hide',
  show: 'Show',
  checking: 'Checking…',
  continueAnyway: 'Continue anyway',
  checkAndStart: 'Check and start',
  ownServer: 'Connect your own server',
  ownServerInfo: 'Any server that speaks the OpenAI chat format works, such as Ollama or LM Studio. Your messages go to that server and no key is sent. Web search and page reading, if you use them, go to separate services.',
  serverAddress: 'Server address',
  findModels: 'Find models',
  model: 'Model',
  modelExample: 'for example llama3.1',
  start: 'Start',
  welcome: 'Welcome to Aielia 👋',
  needsModel: 'Aielia needs an AI model to think with. Let’s connect one — it takes about a minute.',
  orChoose: 'Or choose a provider and paste a key',
  choose: 'Choose a provider and paste a key',
  easiest: 'Easiest start',
  localTitle: 'Local or other server',
  localDesc: 'A model running on your computer (Ollama, LM Studio) or your own server.',
  later: 'Set up later',
}

export const t = messages('chat.setup', english)
