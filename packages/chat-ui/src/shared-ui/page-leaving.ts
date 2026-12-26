/**
 * True while the page is closing or reloading. The browser then ends the requests still out, so a job that "ends" that way has not
 * ended: what says it was running must stay, or the next page cannot say it was cut short.
 */
let leaving = false
if (typeof window !== 'undefined') {
  const gone = (): void => { leaving = true }
  const here = (): void => { leaving = false }
  // `beforeunload` as well as `pagehide`: not every browser waits for the second one to end the requests.
  window.addEventListener('beforeunload', gone)
  window.addEventListener('pagehide', gone)
  // A close that was called off ("leave this page?"), or a page brought back: the person is here again.
  for (const type of ['pageshow', 'pointerdown', 'keydown']) window.addEventListener(type, here, true)
}
export const pageLeaving = (): boolean => leaving
