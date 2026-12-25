import { canvasToWebp } from './import-processing'
import type { CutoutState } from './domain'
import { mendPinholes, mendSleeve } from './repair'

export type CleanupTarget = { id: string; url: string } & (
  | { kind: 'draft'; original: File; cutout: File; prepared?: CutoutState }
  | { kind: 'item'; mediaId: string }
)

type Mask = { alpha: Uint8ClampedArray; worn: boolean; cropped: boolean; obstructed: boolean }

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Could not prepare cleanup')
  return context
}

export function clothingSample(bitmap: ImageBitmap) {
  const sample = surface(256, 256)
  sample.imageSmoothingQuality = 'high'
  sample.fillStyle = '#ddd'
  sample.fillRect(0, 0, 256, 256)
  sample.drawImage(bitmap, 0, 0, 256, 256)
  return sample.getImageData(0, 0, 256, 256)
}

// Each upload queue runs serially, so one short-lived worker can reuse the
// session across the batch. Manual previews get their own cancellation scope.
export class ClothingDetector {
  private worker?: Worker

  close() {
    this.worker?.terminate()
    this.worker = undefined
  }

  async detect(input: Blob | ImageData, signal: AbortSignal): Promise<Mask | null> {
    signal.throwIfAborted()
    let pixels: ImageData
    if (input instanceof Blob) {
      const bitmap = await createImageBitmap(input)
      try {
        pixels = clothingSample(bitmap)
      } finally {
        bitmap.close()
      }
    } else {
      pixels = input
    }
    signal.throwIfAborted()
    const worker = this.worker ??= new Worker(new URL('./cleanup.worker.ts', import.meta.url), { type: 'module' })
    return new Promise<Mask | null>((resolve, reject) => {
      const fail = () => reject(new Error('Cleanup unavailable'))
      signal.addEventListener('abort', fail, { once: true })
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = ({ data }) => data?.error ? fail() : resolve(data)
      worker.postMessage(pixels, [pixels.data.buffer])
    })
  }

  async assess(sample: ImageData, original: File, cutout: File, signal: AbortSignal) {
    const source = await this.detect(sample, signal)
    if (!source?.worn) return null
    // The existing cutout often frames the wearer better. Fall back to the
    // original if background removal took the wearer and some clothing away.
    const framed = await this.detect(cutout, signal)
    const result = framed?.worn
      ? await isolate(cutout, framed.alpha)
      : await isolate(original, source.alpha)
    if (result.tinySubjectWarning) return null
    const hint = source.cropped ? 'Part of the garment may be out of frame. Try a wider photo.'
      : source.obstructed || framed?.obstructed ? 'Check for hidden fabric. A flat photo may work better.'
      : 'Check the edges before saving.'
    return { result, hint }
  }
}

export async function readCutout(target: CleanupTarget, signal?: AbortSignal) {
  if (target.kind === 'draft') return target.cutout
  const response = await fetch(target.url, { signal })
  if (!response.ok) throw new Error('Could not load cutout')
  return response.blob()
}

export async function cleanCutout(target: CleanupTarget, signal: AbortSignal) {
  if (target.kind === 'draft' && target.prepared) return target.prepared
  const cutout = await readCutout(target, signal)
  const detector = new ClothingDetector()
  try {
    const mask = await detector.detect(cutout, signal)
    if (mask) return await isolate(cutout, mask.alpha)
    if (target.kind === 'item') return null
    const source = await detector.detect(target.original, signal)
    return source ? await isolate(target.original, source.alpha) : null
  } finally {
    detector.close()
  }
}

async function isolate(blob: Blob, alpha: Uint8ClampedArray) {
  const bitmap = await createImageBitmap(blob)
  try {
    const mask = surface(256, 256)
    const matte = mask.createImageData(256, 256)
    alpha.forEach((value, i) => { matte.data[i * 4 + 3] = value })
    mask.putImageData(matte, 0, 0)
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height))
    const ctx = surface(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    const { width, height } = ctx.canvas
    ctx.drawImage(bitmap, 0, 0, width, height)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(mask.canvas, 0, 0, width, height)
    return await canvasToWebp(ctx.canvas, 'clothing', true)
  } finally {
    bitmap.close()
  }
}

export async function repairCutout(file: Blob) {
  const image = await createImageBitmap(file)
  try {
    const ctx = surface(image.width, image.height)
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, image.width, image.height)
    const holes = mendPinholes(pixels)
    const sleeve = mendSleeve(pixels)
    if (!holes && !sleeve) return null
    ctx.putImageData(pixels, 0, 0)
    return { result: await canvasToWebp(ctx.canvas, 'repaired'), sleeve }
  } finally {
    image.close()
  }
}
