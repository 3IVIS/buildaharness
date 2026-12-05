// Command-line arguments: `app [command] [options] [--] [words]`. Strict: an unknown option is an error, never ignored.
import { parseArgs } from 'node:util'

export interface ArgOption {
  type: 'boolean' | 'string'
  /** One letter. */
  short?: string
  help: string
}

export interface ArgCommand {
  help: string
  options?: Record<string, ArgOption>
}

export interface ArgSpec {
  name: string
  version: string
  summary?: string
  /** Accepted with or without a command. `--help` and `--version` are built in. */
  options?: Record<string, ArgOption>
  /** A command is recognised only as the first argument. */
  commands?: Record<string, ArgCommand>
}

export type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'error'; message: string }
  | { kind: 'run'; command?: string; options: Record<string, string | boolean | undefined>; words: string[] }

/** `argv` is the user's arguments only, i.e. `process.argv.slice(2)`. */
export function parseCommandLine(argv: readonly string[], spec: ArgSpec): ParsedArgs {
  const commands = spec.commands ?? {}
  const first = argv[0]
  const command = first !== undefined && Object.hasOwn(commands, first) ? first : undefined
  const declared = { ...spec.options, ...(command ? commands[command]!.options : {}) }
  const options: Record<string, { type: 'boolean' | 'string'; short?: string }> = {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  }
  for (const [name, o] of Object.entries(declared)) options[name] = { type: o.type, ...(o.short ? { short: o.short } : {}) }
  try {
    const { values, positionals } = parseArgs({ args: argv.slice(command ? 1 : 0), options, allowPositionals: true, strict: true })
    if (values.help) return { kind: 'help' }
    if (values.version) return { kind: 'version' }
    return { kind: 'run', ...(command ? { command } : {}), options: { ...values } as Record<string, string | boolean | undefined>, words: positionals }
  } catch (e) {
    return { kind: 'error', message: e instanceof Error ? e.message : String(e) }
  }
}

export function commandLineHelp(spec: ArgSpec): string {
  const rows = (entries: [string, string][]): string[] => {
    const width = Math.max(0, ...entries.map(([left]) => left.length))
    return entries.map(([left, help]) => `  ${left.padEnd(width + 2)} ${help}`)
  }
  const optionRows = (options: Record<string, ArgOption>, indent = ''): [string, string][] =>
    Object.entries(options).map(([name, o]) => [`${indent}${o.short ? `-${o.short}, ` : ''}--${name}${o.type === 'string' ? ' <value>' : ''}`, o.help])
  const commands = Object.entries(spec.commands ?? {}).flatMap(([name, c]): [string, string][] => [[name, c.help], ...optionRows(c.options ?? {}, '  ')])
  return [
    `${spec.name} ${spec.version}${spec.summary ? ` — ${spec.summary}` : ''}`,
    '',
    `Usage: ${spec.name}${commands.length ? ' [command]' : ''} [options]`,
    ...(commands.length ? ['', 'Commands:', ...rows(commands)] : []),
    '',
    'Options:',
    ...rows([...optionRows(spec.options ?? {}), ['-h, --help', 'show this help'], ['-v, --version', 'print the version']]),
  ].join('\n')
}
