// Progress a surface can render inline, while a step is still running. It travels as the data of a node's `progress` event, which
// a flow run passes on as `node:event`; code outside a flow hands the same objects to a ProgressListener. Browser-safe.
import type { NodeEvent } from './node-host'

/** How far through a list of known length. `done` counts every item that has settled, the `failed` ones among them. */
export interface CountProgress {
  kind: 'count'
  label: string
  done: number
  total: number
  failed?: number
}

/** What is happening now, where there is nothing to count. */
export interface StageProgress {
  kind: 'stage'
  label: string
  detail?: string
}

export type ProgressEvent = CountProgress | StageProgress

export type ProgressListener = (progress: ProgressEvent) => void

/** One line of plain text. The label may come from model or file content: a terminal surface still has to strip control characters. */
export function progressText(progress: ProgressEvent): string {
  if (progress.kind === 'stage') return progress.detail ? `${progress.label}: ${progress.detail}` : progress.label
  const failed = progress.failed ? ` (${progress.failed} failed)` : ''
  return `${progress.label}: ${Math.min(progress.done, progress.total)} of ${progress.total}${failed}`
}

export function progressNodeEvent(progress: ProgressEvent): NodeEvent {
  return { type: 'progress', data: progress }
}

/** The progress a node event carries; undefined for other events and for progress data in a shape of the node's own. */
export function progressOf(event: NodeEvent): ProgressEvent | undefined {
  if (event.type !== 'progress' || typeof event.data !== 'object' || event.data === null) return undefined
  const data = event.data as Record<string, unknown>
  if (typeof data.label !== 'string') return undefined
  const counted = data.kind === 'count' && Number.isFinite(data.done) && Number.isFinite(data.total)
  return counted || data.kind === 'stage' ? (event.data as ProgressEvent) : undefined
}
