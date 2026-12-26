import { useRef } from 'react'

export interface FilePickerOptions {
  /** The file name extensions and types the chooser offers. */
  accept: string
  /** The hidden field's name, for assistive technology and tests. */
  label: string
  onFile: (file: File) => void
  /** Anything larger is refused with `onError` and these words. */
  limit?: { bytes: number; message: string; onError: (message: string) => void }
}

/** Every app's "Import": a hidden file field, and `pick` to open the chooser from a button or a menu item. Put `input` in the page once. */
export function useFilePicker({ accept, label, onFile, limit }: FilePickerOptions): { pick: () => void; input: React.JSX.Element } {
  const field = useRef<HTMLInputElement>(null)
  const input = (
    <input ref={field} type="file" hidden accept={accept} aria-label={label} onChange={(e) => {
      const file = e.target.files?.[0]
      // Cleared, so choosing the same file again is noticed.
      e.target.value = ''
      if (!file) return
      if (limit && file.size > limit.bytes) limit.onError(limit.message)
      else onFile(file)
    }} />
  )
  return { pick: () => field.current?.click(), input }
}
