import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

/** The widest a drawing can be and still fit across an A4 page held upright, in CSS pixels, whatever margins the printer adds. */
export const PAGE_WIDTH = 680

/** True while the page is being printed, and drawn again before the browser takes its picture of it. */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    const before = (): void => flushSync(() => setPrinting(true))
    const after = (): void => setPrinting(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])
  return printing
}
