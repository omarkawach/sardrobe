import { foregroundMask, normalizeMask, u2netpPath } from '@sardrobe/background-remover'
import { softenShadow } from './background-edges'
import { analysisSize as size, refineCutout } from './refine-cutout'

const wasmBaseUrl = new URL(`/vendor/onnxruntime/${__BACKGROUND_ONNX_RUNTIME_VERSION__}/`, self.location.origin)
  .href
const manifestUrl = new URL(u2netpPath, self.location.origin).href

async function predict(bitmap: ImageBitmap, report: boolean) {
  const result = await foregroundMask(bitmap, {
    manifestUrl,
    wasmBaseUrl,
    backend: 'wasm',
    onProgress: report ? (progress) => self.postMessage({ progress }) : undefined,
  })
  const matte = new ImageData(result.resolution, result.resolution)
  normalizeMask(result.mask).forEach((a, i) => (matte.data[i * 4 + 3] = a * 255))
  return matte
}

function context(size: number) {
  const ctx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Unable to read mask')
  return ctx
}

function scaleMask(matte: ImageData) {
  const layer = context(matte.width)
  layer.putImageData(matte, 0, 0)
  const ctx = context(size)
  ctx.drawImage(layer.canvas, 0, 0, size, size)
  const { data } = ctx.getImageData(0, 0, size, size)
  const mask = new Uint8ClampedArray(size * size)
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3]
  return mask
}

async function invertedMask(rgb: Uint8ClampedArray) {
  const inverted = new ImageData(size, size)
  for (let i = 0; i < rgb.length; i++) inverted.data[i] = i % 4 === 3 ? rgb[i] : 255 - rgb[i]
  const bitmap = await createImageBitmap(inverted)
  try {
    return scaleMask(await predict(bitmap, false))
  } finally {
    bitmap.close()
  }
}

// Align the low-resolution studio outline to the source photo. Bound
// workspace on phones and only change the thin band around the subject.
function studioEdges(bitmap: ImageBitmap, mask: ImageData, shade: number) {
  const scale = Math.min(1, 1536 / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!ctx) return mask
  const layer = context(size)
  layer.putImageData(mask, 0, 0)
  ctx.drawImage(layer.canvas, 0, 0, width, height)
  const matte = ctx.getImageData(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      const a = matte.data[i + 3]
      if (!a) continue
      const p = Math.floor((y * size) / height) * size + Math.floor((x * size) / width)
      if (
        a === 255 &&
        mask.data[4 * p - 8 + 3] > 220 &&
        mask.data[4 * p + 8 + 3] > 220 &&
        mask.data[4 * p - 8 * size + 3] > 220 &&
        mask.data[4 * p + 8 * size + 3] > 220
      )
        continue
      const distance = Math.max(
        Math.abs(pixels[i] - shade),
        Math.abs(pixels[i + 1] - shade),
        Math.abs(pixels[i + 2] - shade),
      )
      matte.data[i + 3] = Math.min(a * 4, Math.max(0, distance - 3) * 16)
    }
  softenShadow(pixels, matte, shade)
  return matte
}

self.onmessage = async ({ data: { bitmap } }: MessageEvent<{ bitmap: ImageBitmap }>) => {
  try {
    let matte = await predict(bitmap, true)
    const ctx = context(size)
    ctx.drawImage(bitmap, 0, 0, size, size)
    const rgb = ctx.getImageData(0, 0, size, size).data
    const original = scaleMask(matte)
    const { alpha, preserve, patch, studio } = await refineCutout(rgb, original, () => invertedMask(rgb))
    if (preserve) {
      // Avoid resampling soft collar edges twice on cropped selfies.
      const scale = size / matte.width
      for (let y = 0; y < matte.height; y++)
        for (let x = 0; x < matte.width; x++) {
          const i = Math.floor((y + 0.5) * scale) * size + Math.floor((x + 0.5) * scale)
          if (!alpha[i] && original[i]) matte.data[(y * matte.width + x) * 4 + 3] = 0
        }
    } else {
      matte = new ImageData(size, size)
      for (let i = 0; i < alpha.length; i++) matte.data[4 * i + 3] = alpha[i]
    }
    if (studio !== undefined) matte = studioEdges(bitmap, matte, studio)
    const overlay = patch ? new ImageData(patch.data, size, size) : undefined
    const transfer: Transferable[] = [bitmap, matte.data.buffer]
    if (overlay) transfer.push(overlay.data.buffer)
    self.postMessage({ bitmap, matte, overlay, mirrored: !!patch?.copied }, { transfer })
  } catch {
    bitmap.close()
    self.postMessage({ error: true })
  }
}
