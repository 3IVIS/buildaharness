// Running compiled code away from the page, with the network and the page's own scripts shut off by the browser, not only by overrides.
//
// The code runs in a Worker inside a sandboxed iframe (`sandbox="allow-scripts"`, so it has an opaque origin: no cookies, no localStorage, no
// access to the page) whose Content-Security-Policy allows no network (`connect-src 'none'`), no scripts except blobs the frame makes itself (the bundle has the shipped libraries inside it), and no eval. A worker made from a blob inherits that policy, so `fetch`, WebSocket,
// EventSource, a dynamic `import()` of an address and a worker started from inside the worker are refused by the browser. Inside the worker the
// same functions are also replaced with refusals (defence in depth, and a plain message instead of a CSP error). A run that takes too long is
// stopped by removing the frame.
//
// This is a guard, not a proof of containment: the strong guarantee is that the code runs only for designs with no hand-written steps
// (compile.ts), that the code is what our generator wrote from a checked design, and that cases use a scripted model. Check it with
// `node scripts/sandbox-check.mjs` (real browser, hostile code, counts the requests that reach a server).

/**
 * SHA-256 as plain JavaScript source, installed as `crypto.subtle.digest` inside the worker (a sandboxed frame is not a secure context, so the
 * browser hides the real one). It answers only 'SHA-256', which is what the compiled app uses to tell a changed file from an unchanged one;
 * any other algorithm is refused. Kept as a string so the worker can run it without importing anything; sandbox.test.ts checks it against the
 * published test vectors.
 */
export const SHA256_SOURCE = `(function () {
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2])
  const rotr = (x, n) => (x >>> n) | (x << (32 - n))
  return function sha256(bytes) {
    const len = bytes.length
    const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6)
    padded.set(bytes)
    padded[len] = 0x80
    const view = new DataView(padded.buffer)
    view.setUint32(padded.length - 8, Math.floor((len * 8) / 0x100000000))
    view.setUint32(padded.length - 4, (len * 8) >>> 0)
    const h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19])
    const w = new Uint32Array(64)
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4)
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
      }
      let [a, b, c, d, e, f, g, hh] = h
      for (let i = 0; i < 64; i++) {
        const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh
    }
    const out = new Uint8Array(32)
    const ov = new DataView(out.buffer)
    for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i])
    return out
  }
})()`

/** The worker's own code (classic, so it can `import()` the bundle). `bundleUrl` is a blob made inside the frame. */
const BOOTSTRAP = (bundleUrl: string, entry: string): string => `
;(async () => {
  // A sandboxed frame is not a secure context, so the browser hides crypto.randomUUID; the compiled app uses it for ids.
  if (self.crypto && !self.crypto.randomUUID) {
    self.crypto.randomUUID = () => {
      const b = self.crypto.getRandomValues(new Uint8Array(16))
      b[6] = (b[6] & 15) | 64
      b[8] = (b[8] & 63) | 128
      const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
      return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)
    }
  }
  if (self.crypto && !self.crypto.subtle) {
    const sha256 = ${SHA256_SOURCE}
    const asBytes = (d) => d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
    Object.defineProperty(self.crypto, 'subtle', { value: { digest: async (alg, data) => {
      if (String(alg && alg.name || alg).toUpperCase() !== 'SHA-256') throw new Error('only SHA-256 is available while the cases run')
      return sha256(asBytes(data)).buffer
    } } })
  }
  const bundle = await import(${JSON.stringify(bundleUrl)})
  const refuse = (what) => function () { throw new Error(what + ' is not available while the cases run') }
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker']) {
    try { Object.defineProperty(self, name, { value: refuse(name), configurable: false, writable: false }) } catch {}
  }
  self.onmessage = async (event) => {
    try { self.postMessage({ ok: true, value: await bundle[${JSON.stringify(entry)}](event.data) }) }
    catch (error) { self.postMessage({ ok: false, message: String(error && error.message || error) }) }
  }
  self.postMessage({ ready: true })
})().catch((error) => self.postMessage({ ok: false, message: String(error && error.message || error) }))
`

/** The frame's own script: builds the blobs and the worker itself (a blob made by the page cannot be loaded from an opaque origin) and relays messages. */
const FRAME_SCRIPT = `
let worker
window.onmessage = (m) => {
  const d = m.data
  try {
    if (d.start) {
      const bundleUrl = URL.createObjectURL(new Blob([d.bundle], { type: 'text/javascript' }))
      const bootUrl = URL.createObjectURL(new Blob([d.boot.replace('__BUNDLE__', bundleUrl)], { type: 'text/javascript' }))
      worker = new Worker(bootUrl)
      worker.onmessage = (e) => parent.postMessage(e.data, '*')
      worker.onerror = (e) => parent.postMessage({ ok: false, message: 'The cases could not run: ' + (e.message || 'the worker failed to load') }, '*')
    } else if (d.cases && worker) worker.postMessage(d.cases)
  } catch (e) { parent.postMessage({ ok: false, message: 'A worker could not be started in this browser: ' + (e && e.message || e) }, '*') }
}
parent.postMessage({ frameReady: true }, '*')
`

const frameDocument = (): string => {
  const csp = `default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'`
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, '&quot;')}"><script>${FRAME_SCRIPT.replace(/<\/script/gi, '<\\/script')}</script>`
}

export type SandboxResult<T> = { ok: true; value: T } | { ok: false; message: string }

/**
 * Runs `bundle[entry](cases)` (`runCases` unless another is named, such as `observeCases`) in the sandbox and gives the result, or why not (it
 * failed, or took longer than `timeoutMs`).The bundle must be self-contained: nothing else can be loaded as a script.
 */
export function runCasesInWorker<T>(bundleCode: string, cases: readonly { name: string; text: string }[], timeoutMs = 60_000, entry = 'runCases'): Promise<SandboxResult<T>> {
  return new Promise<SandboxResult<T>>((resolve) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden'
    const finish = (result: SandboxResult<T>): void => {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      frame.remove()
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, message: `The cases ran for more than ${Math.round(timeoutMs / 1000)} seconds and were stopped.` }), timeoutMs)
    const onMessage = (e: MessageEvent<{ frameReady?: true; ready?: true; ok?: boolean; value?: T; message?: string }>): void => {
      if (e.source !== frame.contentWindow) return
      if (e.data.frameReady) return void frame.contentWindow?.postMessage({ start: true, bundle: bundleCode, boot: BOOTSTRAP('__BUNDLE__', entry) }, '*')
      if (e.data.ready) return void frame.contentWindow?.postMessage({ cases: [...cases] }, '*')
      finish(e.data.ok ? { ok: true, value: e.data.value as T } : { ok: false, message: e.data.message ?? 'the cases failed' })
    }
    window.addEventListener('message', onMessage)
    frame.srcdoc = frameDocument()
    document.body.append(frame)
  })
}
