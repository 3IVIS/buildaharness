import { useEffect } from 'react'

/** Marks a field of the plan that is stored when it is left. */
export const SAVES_ON_LEAVE = 'data-saves-on-leave'

/**
 * A reload or a close does not leave the focused field, so what was typed there was lost. Before the page goes, that field is left (which
 * stores it), and the browser is asked to confirm, so the write has finished by the time anyone says yes. Untouched fields ask nothing.
 */
export function useSaveBeforeLeaving(): void {
  useEffect(() => {
    let entered: { field: Element; value: string } | undefined
    const enter = (e: FocusEvent): void => {
      const field = e.target
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) entered = { field, value: field.value }
    }
    const leaving = (e: Event): void => {
      const field = document.activeElement
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || !field.hasAttribute(SAVES_ON_LEAVE)) return
      if (entered?.field !== field || entered.value === field.value) return
      field.blur()
      e.preventDefault()
    }
    document.addEventListener('focusin', enter)
    window.addEventListener('beforeunload', leaving)
    window.addEventListener('pagehide', leaving)
    return () => {
      document.removeEventListener('focusin', enter)
      window.removeEventListener('beforeunload', leaving)
      window.removeEventListener('pagehide', leaving)
    }
  }, [])
}
