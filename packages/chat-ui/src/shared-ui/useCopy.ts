import { useState } from 'react'

/** A Copy button's state: `copy` puts the text on the clipboard, then `copied` or `failed` is true for a short while. */
export function useCopy(): { copied: boolean; failed: boolean; copy: (text: string) => Promise<void> } {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
    } catch (error) {
      console.error('[could not copy]', error)
      setFailed(true)
      setTimeout(() => setFailed(false), 4000)
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return { copied, failed, copy }
}
