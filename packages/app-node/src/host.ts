// The command-line front end of an app: safe output, fail-closed prompts, slash commands and a one-at-a-time line loop.
import { createInterface, type Interface } from 'node:readline'
import type { AppIdentity } from '@buildaharness/runtime'
import { commandKey, formatCommandHelp, isQuitCommand, type CommandSpec } from './commands.js'
import { createLineQueue } from './line-queue.js'
import { resolveNonInteractiveMode, type NonInteractiveMode } from './non-interactive.js'
import { createPrompter, type Prompter, type SelectOption, type YesNoAnswer } from './prompts.js'
import { oneLine, stripTerminalControls } from './terminal.js'

export interface HostCommand extends CommandSpec {
  /** Without `run`, the entry only appears in help (a subcommand of an entry that has it). */
  run?(args: string[]): void | Promise<void>
}

/** A reason the app refuses to start; show the message to the user as it is. */
export class StartupError extends Error {}

export interface CliHost {
  /** One line or block, control sequences removed. */
  print(text: string): void
  /** The same filter, without the newline: for streamed output. */
  write(text: string): void
  /** False when no answer can be read, and always in `decline` mode. */
  confirm(question: string): Promise<boolean>
  /** `none`: no answer could be read. In `decline` mode the answer is `no`. */
  yesNo(question: string): Promise<YesNoAnswer>
  /** Free text. Undefined when nothing could be read, and in `decline` mode (input is not touched). */
  ask(question: string): Promise<string | undefined>
  /** The last option on any answer that names none. Put the safe choice last. */
  select(question: string, options: readonly SelectOption[]): Promise<string>
  /**
   * Handles input until it closes or the user types `exit`/`quit`: registered commands run, every other non-empty line
   * goes to `handle`, one at a time. Resolves when the queued lines have been handled, and closes the host.
   */
  serve(handle?: (line: string) => Promise<void>): Promise<void>
  /** Ctrl+C goes to the newest listener instead of ending the session, while the host is reading a terminal. Returns the remover. */
  onInterrupt(listener: () => void): () => void
  help(): string
  readonly nonInteractive: NonInteractiveMode | undefined
  close(): void
}

export interface CliHostOptions {
  identity: AppIdentity
  commands?: HostCommand[]
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  /** Default: the `<envPrefix>_NON_INTERACTIVE_APPROVAL` environment variable, if set. */
  nonInteractive?: NonInteractiveMode
  env?: Record<string, string | undefined>
  /** Shown by `serve` when input is a terminal. Default `> `. */
  prompt?: string
}

export function createCliHost(o: CliHostOptions): CliHost {
  const input = o.input ?? process.stdin
  const output = o.output ?? process.stdout
  const isTty = (input as { isTTY?: boolean }).isTTY === true
  const write = (text: string): void => void output.write(stripTerminalControls(text))
  const print = (text: string): void => write(`${text}\n`)

  const variable = `${o.identity.envPrefix}_NON_INTERACTIVE_APPROVAL`
  const mode = o.nonInteractive ?? resolveNonInteractiveMode(o.env ?? process.env, variable, print)
  if (mode === 'require-tty' && !isTty) {
    throw new StartupError(`${o.identity.name} is set to require a terminal (require-tty), but input is not one. Run it in a terminal, or use ${variable}=decline to refuse every approval.`)
  }

  const own = o.commands ?? []
  const builtIn: HostCommand[] = [
    { name: '/help', usage: '/help', description: 'Show this list', run: () => print(help()) },
    { name: '/exit', usage: '/exit (/quit, exit, quit)', description: 'End the session' },
  ]
  // An app's own entry replaces the built-in one of the same name.
  const commands = [...builtIn.filter((b) => !own.some((c) => c.name === b.name)), ...own]
  const help = (): string => formatCommandHelp(commands)
  const table = new Map<string, (args: string[]) => void | Promise<void>>()
  for (const command of commands) {
    if (!command.run) continue
    for (const key of [commandKey(command.name), ...(command.aliases ?? [])]) {
      if (table.has(key)) throw new Error(`Two commands handle "${key}"`)
      table.set(key, command.run)
    }
  }

  // The interface is made on first use, so an app that never reads input does not hold the process open.
  let rl: Interface | undefined
  let prompter: Prompter | undefined
  let closed = false
  let onLine: ((line: string) => void) | undefined
  let onClose: (() => void) | undefined
  /** Lines that arrived before `serve`: they are commands waiting their turn, never answers to a later question. */
  const backlog: string[] = []
  const interrupts: (() => void)[] = []

  function open(): Prompter {
    if (prompter) return prompter
    // An input that already ended never emits 'close' again.
    const ended = closed || (input as { readableEnded?: boolean }).readableEnded === true
    rl = createInterface({ input, output, prompt: o.prompt ?? '> ' })
    rl.on('line', (line) => (onLine ? onLine(line) : void backlog.push(line)))
    rl.on('close', () => {
      closed = true
      onClose?.()
    })
    rl.on('SIGINT', () => {
      const listener = interrupts[interrupts.length - 1]
      if (listener) listener()
      else rl?.close()
    })
    prompter = createPrompter({
      source: rl,
      say: print,
      decline: mode === 'decline',
      declineNotice: `[non-interactive mode: auto-declining — ${variable}=decline]`,
    })
    if (ended) rl.close()
    return prompter
  }

  function close(): void {
    closed = true
    rl?.close()
  }

  async function dispatch(line: string, handle: ((line: string) => Promise<void>) | undefined): Promise<void> {
    const [token = '', ...args] = line.split(/\s+/)
    const run = table.get(token)
    if (run) await run(args)
    else if (handle) await handle(line)
    else print(`Unknown command "${oneLine(token)}". /help lists the commands.`)
  }

  return {
    print,
    write,
    help,
    nonInteractive: mode,
    close,
    yesNo: (question) => open().yesNo(question),
    confirm: (question) => open().confirm(question),
    ask: (question) => (mode === 'decline' ? Promise.resolve(undefined) : open().ask(question)),
    select: (question, options) => open().select(question, options),
    onInterrupt(listener) {
      interrupts.push(listener)
      return () => {
        const at = interrupts.lastIndexOf(listener)
        if (at >= 0) interrupts.splice(at, 1)
      }
    },
    serve(handle) {
      if (onLine) throw new Error('serve() is already running')
      return new Promise((resolve) => {
        let quitting = false
        const showPrompt = (): void => {
          if (isTty && !closed) rl?.prompt()
        }
        const queue = createLineQueue(
          async (line) => {
            if (quitting) return
            if (isQuitCommand(line)) {
              quitting = true
              close()
              return
            }
            await dispatch(line, handle)
          },
          (error) => print(`[error] ${error instanceof Error ? error.message : String(error)}`),
        )
        const take = (raw: string): void => {
          const line = raw.trim()
          if (!line) return showPrompt()
          void queue.enqueue(line).then(showPrompt)
        }
        let finishing = false
        const finish = (): void => {
          if (finishing) return
          finishing = true
          void queue.idle().then(() => {
            onLine = onClose = undefined
            resolve()
          })
        }
        const alreadyClosed = closed
        onClose = finish
        onLine = take
        open()
        for (const line of backlog.splice(0)) take(line)
        if (alreadyClosed || closed) finish()
        else showPrompt()
      })
    },
  }
}
