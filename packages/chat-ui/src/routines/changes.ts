// The open screen and the background runner share only the routine files. Whoever may have written them says so here, and the
// screen reads them again. Changes made outside the app (the command line) are picked up by the same tick and on window focus.
export const ROUTINES_CHANGED = 'aielia:routines-changed'

export const announceRoutinesChanged = (): void => { window.dispatchEvent(new Event(ROUTINES_CHANGED)) }

/** Calls `onChange` when the routines may have changed. Returns the function that stops it. */
export function watchRoutineChanges(onChange: () => void): () => void {
  const shown = (): void => { if (document.visibilityState === 'visible') onChange() }
  window.addEventListener(ROUTINES_CHANGED, onChange)
  window.addEventListener('focus', onChange)
  document.addEventListener('visibilitychange', shown)
  return () => {
    window.removeEventListener(ROUTINES_CHANGED, onChange)
    window.removeEventListener('focus', onChange)
    document.removeEventListener('visibilitychange', shown)
  }
}
