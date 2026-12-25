import { canvasToWebp } from './import-processing'
import type { CutoutState } from './domain'
import { mendPinholes, mendSleeve } from './repair'

export type CleanupTarget = { id: string; url: string } & (
  | { kind: 'draft'; original: File; cutout: File; prepared?: CutoutState }
  | { kind: 'item'; mediaId: string }
)

type Mask = { alpha: Uint8ClampedArray; worn: boolean; cropped: boolean; obstructed: boolean; issue?: 'outfit' | 'blocked' }

function reviewHint(mask: Mask) {
  if (mask.issue === 'outfit') return 'This looks like an outfit. Take a separate photo of each item.'
  if (mask.issue === 'blocked') return 'Part of the garment is hidden. Try a photo with your hands and phone out of the way.'
  if (mask.cropped) return 'Part of the garment may be out of frame. Try a wider photo.'
  if (mask.obstructed) return 'Check for missing sleeves or hidden details. A flat photo may work better.'
  return 'Check the edges before saving.'
}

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

// Requests from the upload queue are serialized. Keep the model warm across
// consecutive photo selections, then release its memory when idle.
export class ClothingDetector {
  private worker?: Worker
  private idle?: ReturnType<typeof setTimeout>

  close() {
    clearTimeout(this.idle)
    this.worker?.terminate()
    this.worker = undefined
  }

  prepare() {
    clearTimeout(this.idle)
    this.worker ??= new Worker(new URL('./cleanup.worker.ts', import.meta.url), { type: 'module' })
    this.idle = setTimeout(() => this.close(), 90000)
    return this.worker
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
    const worker = this.prepare()
    clearTimeout(this.idle)
    const listeners = new AbortController()
    try {
      return await new Promise<Mask | null>((resolve, reject) => {
        const fail = () => reject(new Error('Cleanup unavailable'))
        signal.addEventListener('abort', fail, { signal: listeners.signal })
        worker.onerror = worker.onmessageerror = fail
        worker.onmessage = ({ data }) => data?.error ? fail() : resolve(data)
        worker.postMessage(pixels, [pixels.data.buffer])
      })
    } catch (error) {
      // A cancelled inference must never answer the next photo's request.
      this.close()
      throw error
    } finally {
      listeners.abort()
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      if (this.worker) this.idle = setTimeout(() => this.close(), 90000)
    }
  }

  async assess(sample: ImageData, original: File, cutout: File, signal: AbortSignal, useOriginal = false) {
    // A cropped sleeve may have been partly lost during background removal.
    // Otherwise the tighter cutout excludes distractions and uses one pass.
    const mask = await this.detect(useOriginal ? sample : cutout, signal)
    if (mask?.issue) return { hint: reviewHint(mask), result: null }
    if (!mask?.worn) return null
    const result = await isolate(useOriginal ? original : cutout, mask.alpha)
    if (result.tinySubjectWarning) return null
    return { result, hint: reviewHint(mask) }
  }
}

export async function readCutout(target: CleanupTarget, signal?: AbortSignal) {
  if (target.kind === 'draft') return target.cutout
  const response = await fetch(target.url, { signal })
  if (!response.ok) throw new Error('Could not load cutout')
  return response.blob()
}

export async function cleanCutout(target: CleanupTarget, signal: AbortSignal) {
  if (target.kind === 'draft' && target.prepared) return { preview: target.prepared }
  const cutout = await readCutout(target, signal)
  const detector = new ClothingDetector()
  try {
    let source = cutout
    let mask = await detector.detect(source, signal)
    if (!mask && target.kind === 'draft') {
      source = target.original
      mask = await detector.detect(source, signal)
    }
    if (!mask) return null
    return { preview: await isolate(source, mask.alpha), hint: reviewHint(mask) }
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
