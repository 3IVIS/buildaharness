/**
 * Command handlers as view data: what a slash command does, decided without any terminal.
 * Each handler takes the typed words and ports for what it needs (settings store, confirmation,
 * reload) and returns the blocks of text to show. The surface keeps only reading a line and drawing the blocks.
 * Pure over its ports: no node:* and no DOM imports.
 */

/** The `/config` ports: the settings and the way to save, check and reload them. */
export interface ConfigCommandPorts {
  /** Every setting name, in the order shown in "Known keys". */
  keys: readonly string[]
  isKey(key: string): boolean
  /** The environment variable that pins a setting, or nothing. */
  pinnedBy(key: string): string | undefined
  /** The current settings as a listing. */
  listing(): string
  /** Turn the typed words into the value (throws a user-facing error when they do not fit). */
  parse(key: string, raw: string): unknown
  /** Check a change against the current settings (throws a user-facing error). */
  validateSet(patch: Record<string, unknown>): void
  /** Check that the settings without `key` (all when nothing) can still start (throws a user-facing error). */
  validateReset(key: string | undefined): Promise<void>
  save(patch: Record<string, unknown>): Promise<void>
  confirm(question: string): Promise<boolean>
  /** Apply what was saved (rebuild the assistant). */
  reload(): Promise<void>
  /** The message of an error that is the user's to see, or nothing for an error to rethrow. */
  describeError(error: unknown): string | undefined
}

/** `/config`, `/config set <key> <value>`, `/config reset [key]`: the text blocks to show, in order. */
export async function runConfigCommand(args: readonly string[], ports: ConfigCommandPorts): Promise<string[]> {
  if (args.length === 0) return [`\n${ports.listing()}\n`]
  const known = (): string => ports.keys.join(', ')
  const userError = (err: unknown): string => {
    const message = ports.describeError(err)
    if (message === undefined) throw err
    return message
  }

  if (args[0] === 'set') {
    const key = args[1]
    const raw = args.slice(2).join(' ')
    if (!key || !ports.isKey(key)) return [`\n✗ Unknown config key "${key ?? ''}". Known keys: ${known()}\n`]
    if (!raw) return [`\nUsage: /config set ${key} <value>\n`]
    const pin = ports.pinnedBy(key)
    if (pin !== undefined) return [`\n✗ "${key}" is pinned by ${pin} — unset that env var to change it here.\n`]
    let value: unknown
    try {
      value = ports.parse(key, raw)
    } catch (err) {
      return [`\n✗ ${userError(err)}\n`]
    }
    const patch = { [key]: value }
    try {
      ports.validateSet(patch)
    } catch (err) {
      return [`\n✗ ${userError(err)}\n`]
    }
    await ports.save(patch)
    await ports.reload()
    return [`\n✓ ${key} updated (took effect immediately, no restart needed)\n`]
  }

  if (args[0] === 'reset') {
    const key = args[1]
    if (key && !ports.isKey(key)) return [`\n✗ Unknown config key "${key}". Known keys: ${known()}\n`]
    // A reset must not leave settings that cannot start: the next launch would refuse to run and /config could not repair it.
    try {
      await ports.validateReset(key)
    } catch (err) {
      return [`\n✗ Not reset: ${userError(err)}\n`]
    }
    const target = key ? `"${key}"` : 'ALL settings'
    if (!(await ports.confirm(`\nReset ${target} to default? This takes effect immediately. (y/N) `))) return ['\nCancelled — nothing was reset.\n']
    const clear = key ? { [key]: undefined } : Object.fromEntries(ports.keys.map((k) => [k, undefined]))
    await ports.save(clear)
    await ports.reload()
    return [`\n✓ Reset ${key ?? 'all settings'} to default\n`]
  }

  return ['\nUsage: /config | /config set <key> <value> | /config reset [key]\n']
}

/** The `/layers` ports: the on/off choices of the reasoning layers. */
export interface LayersCommandPorts<Choices> {
  choices(): Choices
  listing(choices: Choices): string
  /** The choices with one layer set on, off, or back to its default (undefined). Throws a user-facing error for a layer that cannot be switched. */
  withChoice(choices: Choices, id: string, on: boolean | undefined): Choices
  save(patch: { layers: Choices }): Promise<void>
  reload(): Promise<void>
  /** Whether an operator's flag pins this layer. */
  isPinned(id: string): boolean
  /** Cautions about the choices as they now stand. */
  warnings(): string[]
  describeError(error: unknown): string | undefined
}

/** `/layers settings|on|off|reset`: the blocks to show (bare `/layers` is the surface's last-turn view). */
export async function runLayersCommand<Choices>(args: readonly string[], ports: LayersCommandPorts<Choices>): Promise<string[]> {
  const [sub, id] = args
  if (sub === 'settings' || sub === 'list') return [`\n${ports.listing(ports.choices())}\n`]
  try {
    if (sub === 'on' || sub === 'off') {
      if (!id) return [`\nUsage: /layers ${sub} <id>\n`]
      await ports.save({ layers: ports.withChoice(ports.choices(), id, sub === 'on') })
    } else if (sub === 'reset') {
      await ports.save({ layers: id ? ports.withChoice(ports.choices(), id, undefined) : ({} as Choices) })
    } else {
      return ['\nUsage: /layers settings | /layers on <id> | /layers off <id> | /layers reset [id]\n']
    }
  } catch (err) {
    const message = ports.describeError(err)
    if (message === undefined) throw err
    return [`\n✗ ${message}\n`]
  }
  await ports.reload()
  const out = [
    id !== undefined && ports.isPinned(id)
      ? `\n✗ Saved, but "${id}" is pinned by its AUDIT_* env flag, so the saved choice has no effect until that is unset.\n`
      : `\n✓ Layers updated (took effect immediately, no restart needed)\n`,
  ]
  for (const warning of ports.warnings()) out.push(`⚠ ${warning}\n`)
  return out
}

/** What `/memory <words>` asks for. The surface runs it against its memory and shows the result. */
export type MemoryRoute =
  | { kind: 'export'; args: string[] }
  | { kind: 'pending'; action: 'confirm' | 'reject'; args: string[] }
  | { kind: 'forget_digest'; id: string | undefined }
  | { kind: 'forget'; args: string[] }
  | { kind: 'history_events'; fact: string | undefined }
  | { kind: 'history' }
  | { kind: 'status' }
  | { kind: 'archive_forget'; selector: string }
  | { kind: 'archive_restore'; selector: string }
  | { kind: 'archive' }
  | { kind: 'toggle'; on: boolean }
  | { kind: 'undo'; selector: string }
  | { kind: 'consolidate'; args: string[] }
  | { kind: 'show' }

export function routeMemoryCommand(args: readonly string[]): MemoryRoute {
  const [sub, a1, a2] = args
  if (sub === 'export') return { kind: 'export', args: args.slice(1) }
  if (sub === 'confirm' || sub === 'reject') return { kind: 'pending', action: sub, args: args.slice(1) }
  if (sub === 'forget' && (a1 === 'digest' || a1 === 'digests')) return { kind: 'forget_digest', id: a2 }
  if (sub === 'forget') return { kind: 'forget', args: args.slice(1) }
  if (sub === 'history' && a1 === 'events') return { kind: 'history_events', fact: a2 || undefined }
  if (sub === 'history') return { kind: 'history' }
  if (sub === 'status') return { kind: 'status' }
  if (sub === 'archive') {
    if (a1 === 'forget') return { kind: 'archive_forget', selector: a2 ?? '' }
    if (a1 === 'restore') return { kind: 'archive_restore', selector: a2 ?? '' }
    return { kind: 'archive' }
  }
  if (sub === 'off' || sub === 'on') return { kind: 'toggle', on: sub === 'on' }
  if (sub === 'undo') return { kind: 'undo', selector: a1 ?? '' }
  if (sub === 'consolidate') return { kind: 'consolidate', args: args.slice(1) }
  return { kind: 'show' }
}

/** What `/memory consolidate <words>` asks for: accept or dismiss one proposal, or run the proposal pass. */
export type ConsolidateRoute = { kind: 'accept' | 'dismiss'; selector: string } | { kind: 'propose' }

export function routeConsolidateCommand(args: readonly string[]): ConsolidateRoute {
  if (args[0] === 'accept' || args[0] === 'dismiss') return { kind: args[0], selector: args[1] ?? '' }
  return { kind: 'propose' }
}

/** `/model [name]`: show the current value, or the `/config set` words that change it. */
export type ModelCommand = { kind: 'show'; message: string } | { kind: 'set'; configArgs: string[] }

export function parseModelCommand(args: readonly string[], current: string | undefined, defaultNote: string): ModelCommand {
  if (args.length === 0) return { kind: 'show', message: current ?? defaultNote }
  return { kind: 'set', configArgs: ['set', 'model', args.join(' ')] }
}

/** `/project [name]`: no argument shows the active project, `clear` reverts to the default, anything else switches. */
export type ProjectCommand =
  | { kind: 'show'; message: string }
  | { kind: 'set'; project: string; message: string }
  | { kind: 'clear'; message: string }

export function parseProjectCommand(args: readonly string[], currentProject: string | undefined): ProjectCommand {
  if (args.length === 0) return { kind: 'show', message: currentProject || '(none)' }
  if (args[0] === 'clear') return { kind: 'clear', message: 'Project reset to the workspace default.' }
  const project = args.join(' ')
  return { kind: 'set', project, message: `Active project: ${project}` }
}

/** What the program was started with. */
export type CliCommand =
  | { command: 'repl' }
  | { command: 'version' }
  | { command: 'help' }
  | { command: 'update'; dryRun: boolean }
  | { command: 'unknown'; argument: string }

/**
 * `argv` is the user-supplied arguments only. An option that is not known (anything starting with `-`, or anything but
 * `--dry-run` after `update`, which installs) is `unknown`; other words, and no arguments at all, are the interactive session.
 */
export function parseCliArgs(argv: readonly string[]): CliCommand {
  const first = argv[0]
  if (first === '--version' || first === '-v' || first === 'version') return { command: 'version' }
  if (first === '--help' || first === '-h' || first === 'help') return { command: 'help' }
  if (first === 'update') {
    const extra = argv.slice(1).find((a) => a !== '--dry-run')
    return extra === undefined ? { command: 'update', dryRun: argv.length > 1 } : { command: 'unknown', argument: extra }
  }
  if (first?.startsWith('-')) return { command: 'unknown', argument: first }
  return { command: 'repl' }
}
