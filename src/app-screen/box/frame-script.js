let worker
window.onmessage = (m) => {
  if (m.source !== parent) return
  const d = m.data
  try {
    if (d && d.boot !== undefined) {
      worker = new Worker(URL.createObjectURL(new Blob([d.boot], { type: 'text/javascript' })))
      // wrapped, so what the app says can never pass for what this frame says
      worker.onmessage = (e) => parent.postMessage({ fromWorker: e.data }, '*')
      worker.onerror = (e) => parent.postMessage({ t: 'refused', message: 'The app could not start: ' + (e.message || 'the worker failed to load') }, '*')
    } else if (d && worker) worker.postMessage(d.toWorker)
  } catch (e) { parent.postMessage({ t: 'refused', message: 'This browser could not start the app: ' + ((e && e.message) || e) }, '*') }
}
parent.postMessage({ frameReady: true }, '*')
