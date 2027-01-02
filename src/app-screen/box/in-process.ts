// The box without a frame, for tests: the same two sides, joined by copying each message as a browser would.
import { serveBox } from './serve'
import type { Port } from './protocol'

export function inProcessBox(): Port {
  let toPage: (m: unknown) => void = () => {}
  let toBox: (m: unknown) => void = () => {}
  const copy = (to: () => (m: unknown) => void) => (m: unknown): void => {
    const data = structuredClone(m)
    queueMicrotask(() => to()(data))
  }
  serveBox({ post: copy(() => toPage), listen: (l) => { toBox = l } })
  return { post: copy(() => toBox), listen: (l) => { toPage = l } }
}
