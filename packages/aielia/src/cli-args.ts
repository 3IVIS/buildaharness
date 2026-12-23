/**
 * Argv parsing for the `aielia` CLI is the shared command_handlers part (pure, no process access);
 * anything unrecognized, including no args at all, resolves to `'repl'`. The help wording is Aielia's own.
 */
export { parseCliArgs, type CliCommand } from '@buildaharness/runtime'

export function cliHelpText(version: string): string {
  return [
    `aielia ${version} — an agent you can hand real work to, held in bounds by a harness.`,
    '',
    'Usage:',
    '  aielia                 start the interactive assistant',
    '  aielia routines help   list, run and schedule routines (routines daemon runs the schedules)',
    '  aielia update          update to the latest release (standalone binary installs)',
    '  aielia update --dry-run  check for an update without installing it',
    '  aielia --version       print the version',
    '  aielia --help          show this help',
    '',
    'https://myaielia.com',
  ].join('\n')
}
