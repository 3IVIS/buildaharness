import type { ChatImage } from '@buildaharness/runtime'
import { ACCEPTED_PICTURE_TYPES } from '@buildaharness/aielia'

/** The longest side sent; providers shrink anything bigger themselves and still charge for the upload. */
const MAX_SIDE = 1568
/** A picture already this small is sent as it is (a redraw would lose an animation or transparency for nothing). */
const KEEP_BYTES = 1_000_000

function base64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** A picture file as what is sent to the model: shrunk to fit, as JPEG, when it is large. Throws on a file that is no picture. */
export async function readPicture(file: File): Promise<ChatImage> {
  if (!ACCEPTED_PICTURE_TYPES.includes(file.type)) throw new Error(`unsupported picture type ${file.type}`)
  // Where the page can decode pictures, a broken file is found here and not by the provider.
  const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(file) : undefined
  const scale = bitmap ? Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height)) : 1
  if (!bitmap || (scale === 1 && file.size <= KEEP_BYTES)) return { mediaType: file.type, data: base64(new Uint8Array(await file.arrayBuffer())) }
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')!
  // JPEG has no transparency: what was transparent is white, not black.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return { mediaType: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1]! }
}
