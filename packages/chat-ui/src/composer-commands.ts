import { EXPLAIN_COMMANDS, formatEmailCommand, type parseEmailCommand } from '@buildaharness/aielia'

/**
 * The slash commands the composer answers itself instead of sending to the model (App.tsx's
 * answerCommand, which runs the runtime's answerChatCommand). composer-commands.test.ts checks this list against COMMAND_REGISTRY, so a command
 * added here needs a registry entry, and a registry command marked for the apps needs a handler here.
 */
export const COMPOSER_COMMANDS: readonly string[] = [...EXPLAIN_COMMANDS, '/email', '/project', '/undo-action']

/**
 * What `/email` answers in the apps. The chat does not know which mail accounts are connected (the Email screen does), so it never says
 * that none is: it says where mail is worked on. In the desktop app the caller opens that screen.
 */
export function appEmailLines(command: ReturnType<typeof parseEmailCommand>, desktop: boolean): string[] {
  if (command.kind !== 'run') return formatEmailCommand(command, true)
  return [command.message, desktop ? 'This is done on the Email screen, which is now open. Ask Aielia there.' : 'Mail is worked on in the Aielia desktop app, on its Email screen. This web page cannot reach your mail.']
}
