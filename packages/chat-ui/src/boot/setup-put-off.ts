// "Set up later" lasts while this tab goes to another app and back; opening the page anew, or reloading it, asks again.
const SETUP_PUT_OFF_KEY = 'aielia.setupLater'
export function putOffSetup(): void {
  try { sessionStorage.setItem(SETUP_PUT_OFF_KEY, '1') } catch { /* asked again on the way back */ }
}
export function setupPutOff(): boolean {
  try {
    const [entry] = performance.getEntriesByType?.('navigation') ?? []
    if ((entry as PerformanceNavigationTiming | undefined)?.type === 'reload') sessionStorage.removeItem(SETUP_PUT_OFF_KEY)
    return sessionStorage.getItem(SETUP_PUT_OFF_KEY) === '1'
  } catch {
    return false
  }
}
