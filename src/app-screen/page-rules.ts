// What the shared-app page may do, as the browser enforces it. One list, put into the page at build and checked by a test: a new
// address or feature cannot slip in without changing this file.
export const PROVIDER_ORIGINS = ['https://openrouter.ai', 'https://api.deepseek.com'] as const

/** `frameScriptHash` is the base64 SHA-256 of the box's frame script, which inherits these rules. */
export const pagePolicy = (frameScriptHash: string): string =>
  [
    "default-src 'none'",
    `script-src 'self' blob: 'sha256-${frameScriptHash}'`,
    'worker-src blob:',
    `connect-src ${PROVIDER_ORIGINS.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ')
