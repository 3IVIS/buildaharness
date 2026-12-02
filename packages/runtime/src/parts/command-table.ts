/**
 * A table of an app's commands and which surface (terminal, window, ...) handles each. The command list, the help
 * and each surface's dispatch keys come from the one table, so a surface and the table cannot drift apart silently.
 * Pure data and functions; no Node and no DOM, so any surface can read it.
 */

export interface CommandRow<S extends string = string> {
  /** The command and any fixed subcommand words, no arguments: '/memory export'. The first word is the dispatch key. */
  name: string
  /** What help prints for it, arguments included. */
  usage: string
  description: string
  /** Other dispatch keys that run the same command ('/new' for '/clear'). */
  aliases?: string[]
  /** `both`, or `<surface>-only` for the one surface that has it. */
  surfaces: 'both' | `${S}-only`
  /** Required unless surfaces is `both`: why the other surface does not have it. */
  reason?: string
}

/** First word of a command name: the key a dispatch table matches on. */
export function dispatchKey(name: string): string {
  return name.split(' ')[0]!
}

function includes<S extends string>(row: CommandRow<S>, surface: S): boolean {
  return row.surfaces === 'both' || row.surfaces === `${surface}-only`
}

/** The rows a surface has, in table order. */
export function commandsFor<S extends string>(rows: readonly CommandRow<S>[], surface: S): CommandRow<S>[] {
  return rows.filter((row) => includes(row, surface))
}

/** Every dispatch key a surface must handle: the command keys plus their aliases, for the rows that include the surface. */
export function dispatchKeysFor<S extends string>(rows: readonly CommandRow<S>[], surface: S): string[] {
  const keys = new Set<string>()
  for (const row of commandsFor(rows, surface)) {
    keys.add(dispatchKey(row.name))
    for (const alias of row.aliases ?? []) keys.add(alias)
  }
  return [...keys]
}

/** What is wrong with the table: a repeated name, an alias that is another command's key, a missing reason. Empty when it is sound. */
export function checkCommandTable<S extends string>(rows: readonly CommandRow<S>[]): string[] {
  const problems: string[] = []
  const names = new Set<string>()
  for (const row of rows) {
    if (names.has(row.name)) problems.push(`repeated name: ${row.name}`)
    names.add(row.name)
    if (row.surfaces !== 'both' && !row.reason?.trim()) problems.push(`no reason for ${row.name}`)
  }
  const keys = new Set(rows.map((row) => dispatchKey(row.name)))
  for (const row of rows) {
    for (const alias of row.aliases ?? []) if (keys.has(alias)) problems.push(`alias ${alias} of ${row.name} is another command's key`)
  }
  return problems
}

export interface CommandMatch<S extends string = string> {
  row: CommandRow<S>
  /** What follows the command words, trimmed ('' for none). */
  args: string
}

/**
 * Finds the command a typed line runs: the row with the most leading words in common with the line (so '/memory forget digest 3'
 * finds '/memory forget digest', not '/memory forget'), or the row an alias names. Returns undefined for an ordinary
 * message. A name matches whole words only, in any case.
 */
export function matchCommand<S extends string>(rows: readonly CommandRow<S>[], line: string, surface?: S): CommandMatch<S> | undefined {
  const words = line.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0 || !words[0]!.startsWith('/')) return undefined
  let best: { row: CommandRow<S>; used: number } | undefined
  for (const row of surface === undefined ? rows : commandsFor(rows, surface)) {
    const candidates = [row.name, ...(row.aliases ?? [])]
    for (const candidate of candidates) {
      const parts = candidate.split(' ')
      if (parts.length > words.length) continue
      if (!parts.every((part, i) => part.toLowerCase() === words[i]!.toLowerCase())) continue
      if (!best || parts.length > best.used) best = { row, used: parts.length }
    }
  }
  return best && { row: best.row, args: words.slice(best.used).join(' ') }
}
