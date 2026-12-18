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

/** The worker's own code (classic, so it can `import()` the bundle). `bundleUrl` is a blob made inside the frame. */
const BOOTSTRAP = (bundleUrl: string, entry: string): string => `
;(async () => {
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
