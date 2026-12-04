/**
 * Part: the skeleton of a chat edit. The text as it is now is saved as a version first, always, so the edit can be undone; then the model is
 * asked (the stage listener hears `asking`), a stop during the call drops its answer whatever it said, a failed answer ends the flow with the
 * app's failed result, and a good one is applied (`applying`, with a short note of how much). The question, the apply step and every result
 * shape are the app's. Browser-safe.
 */

export type ChatStage = 'asking' | 'applying'
export type ChatStageHear = (stage: ChatStage, detail?: string) => void

export interface ChatEditPorts<A, R> {
  /** Saves the present text as a named version. */
  saveVersion(label: string): Promise<void>
  /** Asks the model (and does whatever must come with the answer). */
  ask(): Promise<A>
  /** The result when the answer was a failure, or undefined to go on. */
  failed(answer: A): R | undefined
  /** A short note for the `applying` stage (absent: none). */
  applyingNote?(answer: A): string | undefined
  /** Makes the change. */
  apply(answer: A): Promise<R>
  onStage?: ChatStageHear
  /** Called after the model answered: throw here when the person stopped the run, so the answer is dropped. */
  afterAsk?(): void
}

export async function runChatEdit<A, R>(savedAs: string, ports: ChatEditPorts<A, R>): Promise<R> {
  await ports.saveVersion(savedAs)
  ports.onStage?.('asking')
  const answer = await ports.ask()
  ports.afterAsk?.()
  const failed = ports.failed(answer)
  if (failed !== undefined) return failed
  const note = ports.applyingNote?.(answer)
  if (note !== undefined) ports.onStage?.('applying', note)
  else ports.onStage?.('applying')
  return ports.apply(answer)
}
