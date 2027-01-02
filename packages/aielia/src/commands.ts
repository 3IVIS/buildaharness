/**
 * The one list of slash commands, and which surface handles each. The CLI's /help is projected from it
 * (cli.ts), and two parity tests fail when a surface and this list disagree: cli.test.ts
 * (the dispatch table) and chat-ui's composer-commands.test.ts (the commands the composer intercepts).
 * Pure data: no node:* and no DOM imports, so the browser build can read it.
 */

import { messages } from '@buildaharness/runtime/i18n'
// Type only: app-node is Node code and must not reach the browser bundle.
import type { CommandSpec as BaseCommandSpec } from '@buildaharness/app-node'
// The table logic is the shared command_table part (runtime); this file holds Aielia's rows.
import { dispatchKey as tableCommandKey, dispatchKeysFor as tableDispatchKeysFor, matchCommand, type CommandRow } from '@buildaharness/runtime'

export type CommandSurfaces = 'both' | 'cli-only' | 'gui-only'

export interface CommandSpec extends BaseCommandSpec, CommandRow<'cli' | 'gui'> {
  surfaces: CommandSurfaces
  /** Required unless surfaces is 'both': why the other surface does not have it. 'planned: <phase>' marks a gap the surface-unification plan closes. */
  reason?: string
  /** For a command the apps do not run: where the same thing is there, in words for the person who typed it. */
  appHint?: string
}

const APP_CONTROL = 'the apps use a UI control instead of a composer command'

export const COMMAND_REGISTRY: CommandSpec[] = [
  { name: '/help', appHint: 'The commands here are /why, /sources, /steps, /layers, /plan, /project, /email and /undo-action.', usage: '/help', description: 'Show this list', surfaces: 'cli-only', reason: 'the apps have no command list yet' },
  { name: '/exit', appHint: 'Close the window.', usage: '/exit (/quit, exit, quit)', description: 'End the session', surfaces: 'cli-only', reason: 'an app window is closed, not exited', aliases: ['/quit'] },
  { name: '/clear', appHint: 'Use New chat.', usage: '/clear (/new)', description: 'Delete this conversation and start a fresh one', surfaces: 'cli-only', reason: `${APP_CONTROL} (New chat)`, aliases: ['/new'] },
  { name: '/status', appHint: 'Look in Settings (⚙).', usage: '/status', description: 'Show current model, backend, workspace, and enabled capabilities', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings)` },
  { name: '/export', appHint: 'Use “Download this conversation” in Settings (⚙).', usage: '/export [file]', description: "Save this session's transcript to a markdown file", surfaces: 'cli-only', reason: `${APP_CONTROL} (transcript export)` },
  { name: '/undo', appHint: 'Use Undo.', usage: '/undo', description: 'Remove the last exchange from conversation history — never reverses a real write_file/run_shell_command effect (see /undo-action)', surfaces: 'cli-only', reason: `${APP_CONTROL} (Undo)` },
  { name: '/undo-action', usage: '/undo-action [id]', description: 'List revertible filesystem effects from approved actions, or stage a revert of one for approval', surfaces: 'both' },
  { name: '/memory', appHint: 'Open Settings (⚙), then “Review what Aielia remembers”.', usage: '/memory', description: 'Show learned facts, reminders, pending-confirmation guesses, and experience-store content', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory export', usage: '/memory export [file]', description: 'Save the full, unbounded learned-experience contents (plus facts/reminders/pending) to a JSON file', surfaces: 'cli-only', reason: 'apps export from the Memory panel' },
  { name: '/memory confirm', usage: '/memory confirm <n|category>', description: 'Promote a pending-confirmation guess (or a whole category of them) to durable memory', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory reject', usage: '/memory reject <n|category>', description: 'Discard a pending-confirmation guess (or a whole category of them)', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory forget', usage: '/memory forget <n> [erase]', description: 'Remove an already-learned fact by its number in the "Facts I know" listing; `erase` also scrubs its text from the audit log (otherwise /memory undo can restore it)', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory forget digest', usage: '/memory forget digest [id]', description: 'Erase one stored session digest (or, with no id, all of them)', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory history', usage: '/memory history [events [fact]]', description: 'Show recent memory changes (needs AUDIT_MEMORY_AUDIT_LOG), with the number /memory undo takes; `events` shows each transition with its reason and sources', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory undo', usage: '/memory undo <seq>', description: 'Restore the pre-image of one memory change (a whole consolidation at once)', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory status', usage: '/memory status', description: 'Memory store size vs budget, pending count, write mode, last consolidation', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory archive', usage: '/memory archive [restore <n> | forget <n>]', description: 'List facts set aside (staged forgetting) or replaced by a newer statement; "restore" brings a set-aside one back, "forget" erases one for good', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory consolidate', usage: '/memory consolidate [accept|dismiss <n>]', description: 'Propose merging/tightening overlapping facts and retiring stale ones (staged: nothing changes until you accept); needs AUDIT_MEMORY_CONSOLIDATION', surfaces: 'cli-only', reason: `${APP_CONTROL} (Memory panel)` },
  { name: '/memory off', usage: '/memory off | on', description: 'Stop (or resume) all memory writes for this install; existing facts stay readable and removable', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings)` },
  { name: '/search', appHint: 'Use Search.', usage: '/search <query>', description: 'Search past messages by content — ranked, not just exact-match', surfaces: 'cli-only', reason: `${APP_CONTROL} (search box)` },
  { name: '/model', appHint: 'Change the model in Settings (⚙).', usage: '/model [name]', description: 'Show or switch the active model', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings)` },
  { name: '/routines', appHint: 'Open Routines from the menu next to “Aielia” at the top.', usage: '/routines [list|run|approve|help …]', description: 'Your routines (also as `aielia routines`, where `routines daemon` runs the schedules)', surfaces: 'cli-only', reason: 'planned: U1 — the apps get a Routines screen' },
  { name: '/email', usage: '/email <review|catchup|spam|todo|reply|file|rules|undo>', description: 'Work with your mail: review new mail, show the to-do list, draft a reply, propose filing, show rules, undo a change', surfaces: 'both' },
  { name: '/project', usage: '/project [name]', description: 'Show or switch which project new project-scoped facts are tagged with (/project clear reverts to the workspace default)', surfaces: 'both' },
  { name: '/cost', appHint: 'Token usage is in Settings (⚙).', usage: '/cost', description: 'Show token usage for the last turn and this session', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings → Usage)` },
  { name: '/doctor', appHint: 'The health checks are in Settings (⚙).', usage: '/doctor', description: 'Check proxy/claude-cli/workspace/data-dir health', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings diagnostics)` },
  { name: '/why', usage: '/why', description: 'Explain the last turn: how confident it was, whether it was checked against what was read, and which layers fired', surfaces: 'both' },
  { name: '/layers', usage: '/layers', description: 'Show all 11 harness layers — fired/skipped and why, for the last turn', surfaces: 'both' },
  { name: '/sources', usage: '/sources', description: 'List files/URLs the last turn actually consulted', surfaces: 'both' },
  { name: '/steps', usage: '/steps', description: 'List the tool calls the last turn made, in order', surfaces: 'both' },
  { name: '/plan', usage: '/plan', description: "Show the active structured plan's task status", surfaces: 'both' },
  { name: '/plan graph', usage: '/plan graph [thread-id]', description: 'Draw the active plan as a dependency graph (needs planGraphMode enabled)', surfaces: 'cli-only', reason: `${APP_CONTROL} (plan graph panel)` },
  { name: '/plan sketch', usage: '/plan sketch <request>', description: 'One-shot, advisory plan sketch — no PlanRecord, nothing staged, cannot execute', surfaces: 'cli-only', reason: 'the apps have no plan-sketch entry point yet' },
  { name: '/goals', appHint: 'Open Settings (⚙), then “Review goals for this session”.', usage: '/goals', description: 'Review every known goal thread this session — status, tasks, and visibility (freshly computed / carried over / done / suggested)', surfaces: 'cli-only', reason: `${APP_CONTROL} (Goals panel)` },
  { name: '/config', appHint: 'Use Settings (⚙).', usage: '/config ...', description: 'View or change persisted settings', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings)` },
  { name: '/layers settings', appHint: 'Change reasoning layers in Settings (⚙).', usage: '/layers settings', description: 'List reasoning layers with cost/evidence; /layers on|off|reset <id> to change', surfaces: 'cli-only', reason: `${APP_CONTROL} (Settings)` },
  { name: '/checkpoint', usage: '/checkpoint [clear]', description: 'Inspect, or clear, a stuck in-progress harness checkpoint', surfaces: 'cli-only', reason: 'the apps have no checkpoint inspector yet' },
]

/** The entries the CLI's /help lists, in registry order — add a command to the registry, not here. */
export const CLI_COMMANDS: CommandSpec[] = COMMAND_REGISTRY.filter((c) => c.surfaces !== 'gui-only')

/**
 * Capabilities that are CLI-only on purpose and are not slash commands, so they have no registry entry above.
 * Each is a decision of the owner (D5) and carries the reason.
 */
export const CLI_ONLY_FEATURES: { name: string; reason: string }[] = []

/** First word of a command name: the key the CLI dispatch table and the composer match on. */
export const commandKey = tableCommandKey

/** Every dispatch key a surface must handle: the command keys plus their aliases, for the commands that include that surface. */
export function dispatchKeysFor(surface: 'cli' | 'gui'): string[] {
  return tableDispatchKeysFor<'cli' | 'gui'>(COMMAND_REGISTRY, surface)
}

/**
 * What an app says to a slash line it did not run, so it is never sent to the model as a message; undefined for anything else (an ordinary
 * message, or words after an unknown "/name", which may be a path). Reads only the command table: the line's syntax, never what it means.
 */
export function unhandledCommandNote(message: string): string | undefined {
  const [first = '', ...rest] = message.trim().split(/\s+/)
  if (!/^\/[a-z][a-z-]*$/i.test(first)) return undefined
  // '/layers on x' is a subcommand of the terminal's /layers settings family.
  const line = first.toLowerCase() === '/layers' && rest.length > 0 ? '/layers settings' : message
  const match = matchCommand(COMMAND_REGISTRY, line)
  if (!match) return rest.length > 0 ? undefined : note('notACommand', { command: first })
  const row = match.row as CommandSpec
  if (row.surfaces === 'cli-only') {
    // A family member ('/memory confirm') is found where its first word is.
    const hinted = row.appHint ? row : COMMAND_REGISTRY.find((c) => c.name === commandKey(row.name) && c.appHint)
    return `${note('terminalOnly', { command: row.name })}${hinted ? ` ${t(`${hinted.name} hint`)}` : ''}`
  }
  return note('didNotRun', { command: row.name, usage: row.usage })
}

// The words an app shows about a command, by the command's name (`<name> hint` for where the same thing is in the app).
// Made from the registry, so a new command needs no second entry.
const words: Record<string, string> = Object.fromEntries(
  COMMAND_REGISTRY.flatMap((c) => [[c.name, c.description], ...(c.appHint ? [[`${c.name} hint`, c.appHint] as const] : [])] as const),
)
const t = messages('aielia.commands', words)

const notes = {
  notACommand: '{command} is not a command, so nothing was sent.',
  terminalOnly: '{command} works only in the terminal version, so nothing was sent.',
  didNotRun: '{command} did not run: check what follows it ({usage}). Nothing was sent.',
}
const note = messages('aielia.command-notes', notes)

/**
 * The commands an app's message box can offer while a slash word is being typed: the ones both surfaces run, one per first word, whose name
 * starts with what is typed. Empty once a space follows (the arguments are the person's) and for an ordinary message.
 */
export function appCommandSuggestions(typed: string): { name: string; description: string }[] {
  if (!/^\/[a-z-]*$/i.test(typed)) return []
  const start = typed.toLowerCase()
  // The ones about the last answer come first: they are what a person most often wants.
  const rank = (name: string): number => ['/why', '/sources', '/steps', '/layers', '/plan'].indexOf(name) >>> 0
  return COMMAND_REGISTRY.filter((c) => c.surfaces !== 'cli-only' && c.name === commandKey(c.name) && c.name.startsWith(start))
    .sort((a, b) => rank(a.name) - rank(b.name))
    .map((c) => ({ name: c.name, description: t(c.name) }))
}
