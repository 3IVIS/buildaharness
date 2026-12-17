// Running compiled code away from the page: a module Worker made from the bundle. The worker has no access to the page (no DOM, no
// localStorage, no IndexedDB of the page's own files, no key), is stopped if it runs too long, and has the network switched off before
// the first case runs: the bundle's own imports (the shipped libraries) load first, then fetch, XMLHttpRequest, WebSocket and the like are
// replaced with functions that refuse. This is a guard against generated or edited code reaching out, not a proof of containment: the
// strong guarantee is that the code runs only for designs with no hand-written steps (compile.ts), and that cases use a scripted model.

/** The worker's own code. It is a module so it can import the bundle. */
const BOOTSTRAP = (bundleUrl: string, entry: string): string => `
const bundle = await import(${JSON.stringify(bundleUrl)})
const refuse = (what) => function () { throw new Error(what + ' is not available while the cases run') }
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB', 'caches']) {
  try { Object.defineProperty(self, name, { value: refuse(name), configurable: false, writable: false }) } catch {}
}
self.onmessage = async (event) => {
  try { self.postMessage({ ok: true, value: await bundle[${JSON.stringify(entry)}](event.data) }) }
  catch (error) { self.postMessage({ ok: false, message: String(error && error.message || error) }) }
}
self.postMessage({ ready: true })
`

export type SandboxResult<T> = { ok: true; value: T } | { ok: false; message: string }

/** Runs `bundle[entry](cases)` (`runCases` unless another is named, such as `observeCases`) in a worker and gives the result, or why not (it failed, or took longer than `timeoutMs`). */
export function runCasesInWorker<T>(bundleCode: string, cases: readonly { name: string; text: string }[], timeoutMs = 60_000, entry = 'runCases'): Promise<SandboxResult<T>> {
  const bundleUrl = URL.createObjectURL(new Blob([bundleCode], { type: 'text/javascript' }))
  const bootUrl = URL.createObjectURL(new Blob([BOOTSTRAP(bundleUrl, entry)], { type: 'text/javascript' }))
  return new Promise<SandboxResult<T>>((resolve) => {
    let worker: Worker | undefined
    const finish = (result: SandboxResult<T>): void => {
      clearTimeout(timer)
      worker?.terminate()
      URL.revokeObjectURL(bundleUrl)
      URL.revokeObjectURL(bootUrl)
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, message: `The cases ran for more than ${Math.round(timeoutMs / 1000)} seconds and were stopped.` }), timeoutMs)
    try {
      worker = new Worker(bootUrl, { type: 'module' })
    } catch (e) {
      return finish({ ok: false, message: `A worker could not be started in this browser: ${e instanceof Error ? e.message : String(e)}` })
    }
    worker.onerror = (e) => finish({ ok: false, message: `The cases could not run: ${e.message || 'the worker failed to load'}` })
    worker.onmessage = (e: MessageEvent<{ ready?: true; ok?: boolean; value?: T; message?: string }>) => {
      if (e.data.ready) return void worker?.postMessage([...cases])
      finish(e.data.ok ? { ok: true, value: e.data.value as T } : { ok: false, message: e.data.message ?? 'the cases failed' })
    }
  })
}
