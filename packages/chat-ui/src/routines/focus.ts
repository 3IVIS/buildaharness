/** The keyboard is on nothing that can be used: the page itself, a button now disabled, or an item of a menu that has closed. */
export function focusLost(): boolean {
  const at = document.activeElement as HTMLElement | null
  if (!at || at === document.body || (at as HTMLButtonElement).disabled) return true
  return at.tagName !== 'SUMMARY' && !!at.closest('details:not([open])')
}
