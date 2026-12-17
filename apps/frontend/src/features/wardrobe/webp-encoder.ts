// Safari can decode WebP but responds to a WebP canvas export with PNG.
// Check the actual output before creating a file or sending it to the API.
const qualities = [84, 76, 68, 60, 52, 44, 36]
let useNativeWebp = true

export async function encodeCutout(canvas: HTMLCanvasElement, targetBytes: number) {
  let smallest: Blob | undefined
  let worker: Worker | undefined
  try {
    for (const quality of qualities) {
      let blob: Blob | null = null
      if (useNativeWebp) {
        blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality / 100))
        if (blob && blob.type !== 'image/webp') useNativeWebp = false
      }

      if (!blob || blob.type !== 'image/webp') {
        if (!worker) {
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('Could not read the cutout.')
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
          worker = new Worker(new URL('./webp.worker.ts', import.meta.url), { type: 'module' })
          worker.postMessage(pixels, [pixels.data.buffer])
        }
        blob = await encodeInWorker(worker, quality)
      }
      if (blob.size <= targetBytes) return blob
      if (!smallest || blob.size < smallest.size) smallest = blob
    }
    if (!smallest) throw new Error('Could not convert image to WebP.')
    return smallest
  } finally {
    worker?.terminate()
  }
}

function encodeInWorker(worker: Worker, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    const fail = () => reject(new Error('Could not encode the cutout as WebP. Please retry.'))
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer && data.byteLength) resolve(new Blob([data], { type: 'image/webp' }))
      else fail()
    }
    worker.postMessage(quality)
  })
}
