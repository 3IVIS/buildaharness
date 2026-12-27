// What is uploaded for an attached picture: small ones as they are, large ones shrunk to JPEG, anything else refused.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPicture } from './read-picture'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const file = (type: string, bytes: number[], size = bytes.length): File =>
  ({ type, size, arrayBuffer: async () => new Uint8Array(bytes).buffer }) as unknown as File
const decodes = (width: number, height: number) => vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height })))

function canvas() {
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() }
  const element = { width: 0, height: 0, getContext: () => context, toDataURL: vi.fn(() => 'data:image/jpeg;base64,SlBH') }
  vi.spyOn(document, 'createElement').mockReturnValue(element as unknown as HTMLCanvasElement)
  return { element, context }
}

describe('readPicture', () => {
  it('refuses a file that is not an accepted picture, before decoding it', async () => {
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    await expect(readPicture(file('application/pdf', [1]))).rejects.toThrow(/unsupported picture type/)
    expect(decode).not.toHaveBeenCalled()
  })

  it('sends a small picture unchanged', async () => {
    decodes(100, 100)
    expect(await readPicture(file('image/png', [104, 105]))).toEqual({ mediaType: 'image/png', data: btoa('hi') })
  })

  it('shrinks a wide picture to 1568 on its longest side, on white', async () => {
    decodes(3136, 1000)
    const { element, context } = canvas()
    expect(await readPicture(file('image/png', [1]))).toEqual({ mediaType: 'image/jpeg', data: 'SlBH' })
    expect([element.width, element.height]).toEqual([1568, 500])
    expect(context.fillStyle).toBe('#fff')
    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1568, 500)
  })

  it('redraws a heavy picture even when its size on screen is small', async () => {
    decodes(200, 100)
    const { element } = canvas()
    expect((await readPicture(file('image/png', [1], 2_000_000))).mediaType).toBe('image/jpeg')
    expect([element.width, element.height]).toEqual([200, 100])
  })

  it('reports a broken picture instead of sending it', async () => {
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('decode failed') })
    await expect(readPicture(file('image/png', [1]))).rejects.toThrow('decode failed')
  })
})
