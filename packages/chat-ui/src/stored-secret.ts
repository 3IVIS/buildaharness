/**
 * What the desktop page holds instead of a saved key: a placeholder that says one is in the OS keychain. The Rust side
 * (src-tauri/src/net_guard.rs) puts the real key into the request, and only for the destinations that key is for. A browser
 * tab never has one of these.
 */
export type SecretName = 'apiKey' | 'authToken' | 'braveApiKey' | 'githubToken'

export const storedSecret = (name: SecretName): string => `keychain:${name}`

export const isStoredSecret = (value: unknown): boolean => typeof value === 'string' && /^keychain:(apiKey|authToken|braveApiKey|githubToken)$/.test(value)

/** On focusing a key field that holds a saved key: select it all, so typing replaces it. */
export function selectStored(event: { target: HTMLInputElement }): void {
  if (isStoredSecret(event.target.value)) event.target.select()
}

/**
 * The value of a key field after an edit. `previous` standing for a saved key, what was typed beside it or over it is the new
 * key, and deleting part of it clears it. Any other field value is taken as typed.
 */
export function editedSecret(previous: string | undefined, next: string): string {
  if (!previous || !isStoredSecret(previous)) return next
  if (next.includes(previous)) return next.replace(previous, '') || next
  return previous.includes(next) ? '' : next
}
