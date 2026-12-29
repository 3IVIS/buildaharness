/** How the host (src-tauri) begins an error when the person said no in a system dialog. */
const DECLINED = 'declined_by_user: '

/**
 * The error for a host message that says the person declined, or undefined. Its message is what the screen shows: the shared
 * error classes know it by name and add nothing about a failure. `retryable`: asking again shows the dialog again.
 */
export function declinedError(message: string, retryable: boolean): Error | undefined {
  if (!message.startsWith(DECLINED)) return undefined
  return Object.assign(new Error(message.slice(DECLINED.length)), { name: 'DeclinedByUserError', retryable })
}
