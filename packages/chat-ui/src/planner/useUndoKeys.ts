import { useEffect, useRef } from 'react'
import { t } from '../messages/plan'
import { outlineCommand } from '@buildaharness/runtime'
import type { PlanStoreService, Workplan } from '@buildaharness/aielia'

/** Where Ctrl/Cmd+Z belongs to the text being typed, not to the plan. */
const TYPING = 'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), [role="dialog"]'

/** Undo and redo of the plan from anywhere on the page, for as long as the view that calls this is shown. */
export function useUndoKeys(step: (way: 'undo' | 'redo') => void): void {
  const now = useRef(step)
  now.current = step
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      // A field that handled it itself (an untouched task title) has already said so.
      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest(TYPING))) return
      const cmd = outlineCommand(e)
      if (cmd !== 'undo' && cmd !== 'redo') return
      e.preventDefault()
      now.current(cmd)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
}

/** One step of undo or redo of a plan, said in words; what was stored is shown. */
export async function stepPlan(plans: PlanStoreService, planId: string, way: 'undo' | 'redo', say: (text: string) => void, show: (plan: Workplan) => void): Promise<void> {
  const done = await plans[way](planId)
  if (!done.ok) return say(done.reason)
  say(t(way === 'undo' ? 'undidWord' : 'redidWord', { label: done.label }))
  show(done.plan)
}
