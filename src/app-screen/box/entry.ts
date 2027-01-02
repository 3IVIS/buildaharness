// The script of the box's worker. It is built into one self-contained file (vite-plugin-app-box) and started by the frame.
import './jitless'
import { serveBox } from './serve'

const scope = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null }
const post = scope.postMessage.bind(scope)
serveBox({
  post: (m) => post(m),
  listen: (listener) => { scope.onmessage = (e) => listener(e.data) },
})
