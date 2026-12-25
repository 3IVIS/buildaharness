// Saving or forgetting the connection builds a page's screen anew. This carries over that the person was at the connection, so the new screen
// opens there again and gives it the keyboard instead of dropping both.
let pending = false

export const returnToConnection = (): void => { pending = true }

export function takeReturnToConnection(): boolean {
  const was = pending
  pending = false
  return was
}
