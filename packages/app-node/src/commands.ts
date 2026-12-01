// A list of slash commands, the keys they dispatch on, and the help text made from the same list.
import { oneLine } from './terminal.js'

export interface CommandSpec {
  /** The command and any fixed subcommand words, no arguments: '/memory export'. The first word is the dispatch key. */
  name: string
  /** What help prints for it, arguments included. */
  usage: string
  description: string
  /** Other dispatch keys that run the same command ('/new' for '/clear'). */
  aliases?: string[]
}

/** First word of a command name: the key a dispatch table matches on. */
export function commandKey(name: string): string {
  return name.split(' ')[0]!
}

/** One line per command: usage, padded, then the description. */
export function formatCommandHelp(commands: readonly CommandSpec[]): string {
  const width = Math.max(0, ...commands.map((c) => c.usage.length))
  return commands.map((c) => `  ${c.usage.padEnd(width + 2)} ${oneLine(c.description)}`).join('\n')
}

const QUIT_WORDS: ReadonlySet<string> = new Set(['exit', 'quit', '/exit', '/quit'])

/** A bare `exit` / `quit` (with or without a leading slash, any case) ends the session; anything longer is an ordinary message. An exact command match, not a reading of the message. */
export function isQuitCommand(message: string): boolean {
  return QUIT_WORDS.has(message.trim().toLowerCase())
}
