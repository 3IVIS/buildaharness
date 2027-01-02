// What holds inside the box, apart from the frame that makes it (scripts/app-box-check.mjs tries it in real browsers).
import { SHA256_SOURCE } from './sha256-source'

export const BOX_POLICY = "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'"

/** The ways out are replaced with refusals, on top of the browser's own rule. */
export const NO_WAY_OUT = `
;(() => {
  const refuse = (what) => function () { throw new Error(what + ' is not available to an app') }
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker']) {
    try { Object.defineProperty(self, name, { value: refuse(name), configurable: false, writable: false }) } catch {}
  }
})();
`

// A frame with no origin is not a secure context, so the browser hides these; the parts use them. Added after the app's code
// has loaded: a library in it probes crypto.subtle as it loads, with another algorithm.
const MISSING_CRYPTO = `
;(() => {
  if (!self.crypto.randomUUID) self.crypto.randomUUID = () => {
    const b = self.crypto.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)
  }
  if (!self.crypto.subtle) {
    const sha256 = ${SHA256_SOURCE}
    const asBytes = (d) => d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
    Object.defineProperty(self.crypto, 'subtle', { value: { digest: async (alg, data) => {
      if (String((alg && alg.name) || alg).toUpperCase() !== 'SHA-256') throw new Error('only SHA-256 is available here')
      return sha256(asBytes(data)).buffer
    } } })
  }
})();
`

/** The worker's whole script. */
export const boxScript = (code: string): string => `${NO_WAY_OUT}${code}${MISSING_CRYPTO}`
