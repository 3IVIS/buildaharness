// The box itself: a sandboxed frame with no origin of its own (no cookies, no storage, no way into the page), holding a worker
// whose rules allow no network at all. Messages are the only way in or out.
import code from 'virtual:app-box'
import FRAME_SCRIPT from './frame-script.js?raw'
import { BOX_POLICY, boxScript } from './box-rules'
import type { Port } from './protocol'

export function openFrame(): Port {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden'
  const queued: unknown[] = []
  let started = false
  let listener: (m: unknown) => void = () => {}
  const hear = (e: MessageEvent<{ frameReady?: true; fromWorker?: unknown; t?: string }>): void => {
    if (e.source !== frame.contentWindow) return
    if (e.data?.fromWorker !== undefined) return listener(e.data.fromWorker)
    if (e.data?.t === 'refused') return listener(e.data)
    // one worker per box
    if (!e.data?.frameReady || started) return
    frame.contentWindow!.postMessage({ boot: boxScript(code) }, '*')
    started = true
    for (const m of queued.splice(0)) frame.contentWindow!.postMessage({ toWorker: m }, '*')
  }
  window.addEventListener('message', hear)
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${BOX_POLICY}"><script>${FRAME_SCRIPT}</script>`
  document.body.append(frame)
  return {
    post: (m) => (started ? frame.contentWindow?.postMessage({ toWorker: m }, '*') : void queued.push(m)),
    listen: (l) => { listener = l },
    close: () => { window.removeEventListener('message', hear); frame.remove() },
  }
}
