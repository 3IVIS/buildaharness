import { focusIsAdrift } from '../shared-ui/focus-keeper'

/** The keyboard is on nothing that can be used: adrift (see focus-keeper), a button now disabled, or an item of a menu that has closed. */
export function focusLost(): boolean {
  if (focusIsAdrift()) return true
  const at = document.activeElement as HTMLElement
  if ((at as HTMLButtonElement).disabled) return true
  return at.tagName !== 'SUMMARY' && !!at.closest('details:not([open])')
}
