import encode from '@jsquash/webp/encode.js'

// Transfer the cutout once and reuse its pixels across quality attempts.
let pixels: ImageData
self.onmessage = async ({ data }: MessageEvent<ImageData | number>) => {
  if (typeof data !== 'number') {
    pixels = data
    return
  }
  try {
    const buffer = await encode(pixels, { quality: data })
    self.postMessage(buffer, { transfer: [buffer] })
  } catch {
    self.postMessage(null)
  }
}
