import { useEffect, useRef } from 'react'
import { safeStorage } from '../shared-ui/safe-storage'
import type { WorkplanOperation } from '@buildaharness/aielia'

/** Marks a field of the plan that is stored when it is left. */
export const SAVES_ON_LEAVE = 'data-saves-on-leave'

const UNSAVED_KEY = 'aielia-plan.unsaved'
interface Unsaved { plan: string; label: string; ops: WorkplanOperation[] }

/**
 * Storing an edit takes several steps, and a reload or close cuts them off. A change to a task's own fields is therefore noted at once, in
 * the same turn, and forgotten when it is stored; a note still there at the next load is stored then. Only such changes: doing one twice
 * does no harm, which is not so for adding or removing. Returns how to forget the note.
 */
export function noteUnsaved(plan: string, label: string, ops: WorkplanOperation[]): () => void {
  if (!ops.every((op) => op.op === 'update_task')) return () => undefined
  const note = JSON.stringify({ plan, label, ops } satisfies Unsaved)
  try { window.localStorage.setItem(UNSAVED_KEY, note) } catch { return () => undefined }
  return () => { if (window.localStorage.getItem(UNSAVED_KEY) === note) window.localStorage.removeItem(UNSAVED_KEY) }
}

/**
 * A reload or a close does not leave the focused field: it is left here, which stores it (see `noteUnsaved`). And what was noted but never
 * stored is stored when its plan is next opened.
 */
export function useSaveBeforeLeaving(openPlan: string | undefined, store: (label: string, ops: WorkplanOperation[]) => void): void {
  const storing = useRef(store)
  storing.current = store
  useEffect(() => {
    const leaving = (): void => {
      const field = document.activeElement
      if (field instanceof HTMLElement && field.hasAttribute(SAVES_ON_LEAVE)) field.blur()
    }
    window.addEventListener('beforeunload', leaving)
    window.addEventListener('pagehide', leaving)
    return () => {
      window.removeEventListener('beforeunload', leaving)
      window.removeEventListener('pagehide', leaving)
    }
  }, [])
  useEffect(() => {
    if (!openPlan) return
    let left: Unsaved | null = null
    try { left = JSON.parse(window.localStorage.getItem(UNSAVED_KEY) ?? 'null') as Unsaved | null } catch { safeStorage.removeItem(UNSAVED_KEY) }
    if (left?.plan === openPlan) storing.current(left.label, left.ops)
  }, [openPlan])
}
