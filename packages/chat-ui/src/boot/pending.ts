// What the person did on the loading screen, handed to the chat once it has loaded. The typed text itself is the composer's draft.
const SEND_KEY = 'aielia.sendOnLoad'
let send = false
let focus = false

export function askSend(): void { send = true }
export function focusComposer(): void { focus = true }

/** A reload (to try a failed load again) must not forget that Send was pressed. */
export function keepPendingSend(): void {
  if (!send) return
  try { sessionStorage.setItem(SEND_KEY, '1') } catch { /* the text is kept; only Send has to be pressed again */ }
}

export function takePendingSend(): boolean {
  let kept = false
  try {
    kept = sessionStorage.getItem(SEND_KEY) === '1'
    sessionStorage.removeItem(SEND_KEY)
  } catch { /* nothing kept */ }
  const wanted = send || kept
  send = false
  return wanted
}

export function takeComposerFocus(): boolean {
  const wanted = focus
  focus = false
  return wanted
}
