/**
 * `localStorage` that never throws. Where site storage is blocked even reaching it raises a SecurityError, and where it is full a write raises:
 * a read then finds nothing, and what is written lasts only as long as the screen itself.
 */
export const safeStorage = {
  getItem: (key: string): string | null => {
    try { return window.localStorage.getItem(key) } catch { return null }
  },
  setItem: (key: string, value: string): void => {
    try { window.localStorage.setItem(key, value) } catch { /* not kept */ }
  },
  removeItem: (key: string): void => {
    try { window.localStorage.removeItem(key) } catch { /* nothing kept */ }
  },
}

/** Why a screen could not start, in words for the person: a browser that blocks storage says only "SecurityError: The operation is insecure." */
export function startFailure(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const blocked = (error as { name?: unknown } | null)?.name === 'SecurityError' || /\bSecurityError\b/.test(text)
  return blocked ? 'this browser is blocking storage for this site. Allow site storage (cookies and site data) for this site, then reload the page.' : text
}

/** An error's words for the person. A full browser storage says only "QuotaExceededError". */
export function readableError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const full = (error as { name?: unknown } | null)?.name === 'QuotaExceededError' || /\bQuotaExceededError\b/.test(text)
  return full ? 'This browser is out of storage space, so nothing was saved. Free some space, then try again.' : text
}
