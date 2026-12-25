import { precutPlan, trimPrecut, type WearerEvidence } from './precut-cleanup'
import { refineNeckline } from './neckline'
import { canvasToWebp } from './import-processing'
import { mendPinholes, mendSleeve } from './repair'

export const shoulderMessage = 'We filled in the shoulder where hair covered it. Check the cropped edges.'

export type CleanupTarget = { id: string; url: string } & (
  | { kind: 'draft'; original: File; cutout: File; shoulderRepaired?: boolean }
  | { kind: 'item'; mediaId: string }
)

type Mask = { evidence?: WearerEvidence; alpha: Uint8ClampedArray; upperHair?: Uint8Array; worn: boolean; cropped: boolean; obstructed: boolean; issue?: 'outfit' | 'blocked' }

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
    return this.worker
  }

  closeWhenIdle() {
    clearTimeout(this.idle)
    if (this.worker) this.idle = setTimeout(() => this.close(), 90000)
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
    }
  }

  async assess(sample: ImageData, original: File, cutout: File, signal: AbortSignal, useOriginal = false, precut?: ImageData) {
    // The first pass can trim away a sleeve or the only visible patch of neck.
    // Otherwise the tighter cutout excludes distractions and uses one pass.
    const mask = await this.detect(useOriginal ? sample : cutout, signal)
    if (mask?.issue) return { hint: reviewHint(mask), result: null, outfitDetected: mask.issue === 'outfit' }
    if (precut && !mask?.worn && precutPlan(precut, mask?.evidence)) {
      const trimmed = await trimTransparent(original, mask?.evidence, signal)
      if (trimmed) return { ...trimmed, mirror: false, outfitDetected: false }
    }
    if (!mask?.worn) return null
    // An accessory near the edge can be mistaken for a wearer. Avoid
    // replacing the main subject with a small or off-center fragment.
    if (!coversSubject(mask.alpha)) return { result: null, hint: 'Check that the cutout shows the right item.' }
    const result = await isolate(useOriginal ? original : cutout, mask)
    if (result.tinySubjectWarning) return null
    return { result, hint: reviewHint(mask), mirror: mask.obstructed }
  }
}

async function trimTransparent(file: Blob, evidence: WearerEvidence | undefined, signal: AbortSignal) {
  const bitmap = await createImageBitmap(file)
  try {
    signal.throwIfAborted()
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
    const ctx = surface(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    const { width, height } = ctx.canvas
    ctx.drawImage(bitmap, 0, 0, width, height)
    const pixels = ctx.getImageData(0, 0, width, height)
    const removed = trimPrecut(pixels, evidence)
    if (!removed) return null
    ctx.putImageData(pixels, 0, 0)
    return {
      result: await canvasToWebp(ctx.canvas, 'clothing'),
      hint: removed === 'hanger' ? 'Hanger removed. Check the collar.' :
        removed === 'mannequin' ? 'Mannequin removed. Check the collar and hem.' : 'Check the edges where the clothing was covered.',
    }
  } finally {
    bitmap.close()
  }
}

export function coversSubject(alpha: Uint8ClampedArray) {
  const size = Math.sqrt(alpha.length)
  let area = 0
  let center = 0
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < 128) continue
    area++
    if (Math.abs(i % size - size / 2) < size / 4 && Math.abs(i / size - size / 2) < size / 4) center++
  }
  return area >= alpha.length * 0.08 && center >= alpha.length * 0.04
}

export async function readCutout(target: CleanupTarget, signal?: AbortSignal) {
  if (target.kind === 'draft') return target.cutout
  const response = await fetch(target.url, { signal })
  if (!response.ok) throw new Error('Could not load cutout')
  return response.blob()
}

export async function cleanCutout(target: CleanupTarget, signal: AbortSignal) {
  const cutout = await readCutout(target, signal)
  const detector = new ClothingDetector()
  try {
    let source = cutout
    let mask = await detector.detect(source, signal)
    if (!mask && target.kind === 'draft') {
      source = target.original
      mask = await detector.detect(source, signal)
    }
    if (!mask?.issue && !mask?.worn) {
      const trimmed = await trimTransparent(cutout, mask?.evidence, signal)
      if (trimmed) return { preview: trimmed.result, hint: trimmed.hint }
    }
    if (!mask) return null
    if (mask.issue === 'outfit') return { preview: null, hint: reviewHint(mask), outfitDetected: true }
    const preview = await isolate(source, mask)
    return { preview, hint: preview.shoulderRepaired ? shoulderMessage : reviewHint(mask) }
  } finally {
    detector.close()
  }
}

async function isolate(blob: Blob, detection: Mask) {
  const bitmap = await createImageBitmap(blob)
  try {
    const mask = surface(256, 256)
    const matte = mask.createImageData(256, 256)
    detection.alpha.forEach((value, i) => { matte.data[i * 4 + 3] = value })
    mask.putImageData(matte, 0, 0)
    const scale = Math.min(1, (detection.upperHair ? 1536 : 2560) / Math.max(bitmap.width, bitmap.height))
    const ctx = surface(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    const { width, height } = ctx.canvas
    ctx.drawImage(bitmap, 0, 0, width, height)
    const source = detection.upperHair && !detection.issue ? ctx.getImageData(0, 0, width, height) : null
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(mask.canvas, 0, 0, width, height)
    let shoulderRepaired = false
    if (source && detection.upperHair) {
      const cutout = ctx.getImageData(0, 0, width, height)
      shoulderRepaired = refineNeckline(source, cutout, detection.upperHair)
      ctx.putImageData(cutout, 0, 0)
    }
    const result = await canvasToWebp(ctx.canvas, 'clothing', {
      isolateMainSubject: true,
      checkShirt: detection.worn && !detection.issue && !detection.cropped && !detection.upperHair,
    })
    return { ...result, shoulderRepaired }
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

export async function reconstructShirt(file: Blob, signal: AbortSignal, mirror = false) {
  const image = await createImageBitmap(file)
  const ctx = surface(image.width, image.height)
  try {
    ctx.drawImage(image, 0, 0)
  } finally {
    image.close()
  }
  signal.throwIfAborted()
  const input = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const worker = new Worker(new URL('./reconstruct.worker.ts', import.meta.url), { type: 'module' })
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), 15000)
  try {
    const pixels = await new Promise<ImageData>((resolve, reject) => {
      const fail = () => reject(new Error('Couldn’t repair this sleeve. The cutout is unchanged.'))
      worker.onerror = worker.onmessageerror = fail
      signal.addEventListener('abort', fail, { signal: timeout.signal })
      timeout.signal.addEventListener('abort', fail, { once: true })
      worker.onmessage = ({ data }) => data instanceof ImageData ? resolve(data) : fail()
      worker.postMessage(input, [input.data.buffer])
    })
    ctx.canvas.width = pixels.width
    ctx.canvas.height = pixels.height
    // Correct likely mirror selfies before the single WebP encode.
    if (mirror) {
      const rgba = new Uint32Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height)
      for (let y = 0; y < pixels.height; y++) {
        const start = y * pixels.width
        rgba.subarray(start, start + pixels.width).reverse()
      }
    }
    ctx.putImageData(pixels, 0, 0)
  } finally {
    clearTimeout(timer)
    timeout.abort()
    worker.terminate()
  }
  signal.throwIfAborted()
  return canvasToWebp(ctx.canvas, 'reconstructed')
}
