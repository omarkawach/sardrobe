import { canvasToWebp } from './import-processing'

export type CleanupTarget = { id: string; url: string } & (
  | { kind: 'draft'; original: File; cutout: File }
  | { kind: 'item'; mediaId: string }
)

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Could not prepare cleanup')
  return context
}

export async function cleanCutout(target: CleanupTarget, signal: AbortSignal) {
  const cutout = target.kind === 'draft'
    ? target.cutout
    : await fetch(target.url, { signal }).then(response => {
      if (!response.ok) throw new Error('Could not load cutout')
      return response.blob()
    })
  signal.throwIfAborted()
  const worker = new Worker(new URL('./cleanup.worker.ts', import.meta.url), { type: 'module' })
  try {
    // Prefer the tightly framed cutout. Background removal can already have
    // removed the wearer along with a sleeve, so retry the draft source once.
    const result = await isolate(cutout, worker, signal)
    if (result || target.kind === 'item') return result
    return await isolate(target.original, worker, signal)
  } finally {
    worker.terminate()
  }
}

async function isolate(blob: Blob, worker: Worker, signal: AbortSignal) {
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(blob)
  try {
    const mask = surface(256, 256)
    mask.imageSmoothingQuality = 'high'
    mask.fillStyle = '#ddd'
    mask.fillRect(0, 0, 256, 256)
    mask.drawImage(bitmap, 0, 0, 256, 256)
    const pixels = mask.getImageData(0, 0, 256, 256)
    signal.throwIfAborted()
    const alpha = await new Promise<Uint8ClampedArray | null>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      worker.onerror = () => reject(new Error('Cleanup unavailable'))
      worker.onmessage = ({ data }) => data.error ? reject(new Error('Cleanup unavailable')) : resolve(data.alpha)
      worker.postMessage(pixels, [pixels.data.buffer])
    })
    signal.throwIfAborted()
    if (!alpha) return null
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
