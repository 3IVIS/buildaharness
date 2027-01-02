import { messages } from '@buildaharness/runtime/i18n'

/** The words of the tool servers section of Settings. */
export const english = {
  unreachable: 'Could not reach that server. In a browser it has to allow this page (CORS).',
  section: 'Tool servers',
  title: 'Tool servers (MCP)',
  intro: 'Off until you add one. Aielia asks before each call and shows what would be sent. Only add servers you trust: what you approve goes to them.',
  notWithCli: 'The Claude command line connection cannot use these tools.',
  readAgain: 'Read the tools of {name} again',
  removeNamed: 'Remove {name}',
  removeQuestion: 'Remove the tool server “{name}”? Its address and token are forgotten.',
  remove: 'Remove',
  removeTitle: 'Remove?',
  noTools: 'It offers no tools.',
  noDescription: 'No description.',
  readsOnly: 'The server says this tool only reads.',
  autoRun: 'Only reads: run without asking',
  address: 'Server address',
  name: 'Name (optional)',
  token: 'Token (if it needs one)',
  reading: 'Reading…',
  add: 'Add server',
}

export const t = messages('chat.tool-servers', english)
