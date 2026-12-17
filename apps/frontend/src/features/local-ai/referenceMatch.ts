import type { WardrobeItem } from '../wardrobe/domain'
import { labelImage } from './planningTools'

type Media = NonNullable<WardrobeItem['media']>
const thumbnails = new WeakMap<Media, Uint8ClampedArray>()
const gridSize = 24
const blockSize = 8
const edge = gridSize * blockSize
const maxCandidates = 24
const parallelReads = 3

// Compare the whole cutout including its silhouette. Do not infer identity
// from filenames, dimensions alone, or the most similar unrelated garment.
async function thumbnail(blob: Blob) {
  const bitmap = await createImageBitmap(blob)
  try {
    const ratio = bitmap.width / bitmap.height
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = edge
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image comparison unavailable.')
    ctx.drawImage(bitmap, 0, 0, edge, edge)
    return { ratio, pixels: averageBlocks(ctx.getImageData(0, 0, edge, edge).data) }
  } finally {
    bitmap.close()
  }
}

// Directly resizing to 24px samples different edges on a compressed export.
// Average 8×8 blocks, weighting fabric colors by opacity to ignore empty space.
export function averageBlocks(data: Uint8ClampedArray) {
  const pixels = new Uint8ClampedArray(gridSize * gridSize * 4)
  let offset = 0
  for (let y = 0; y < edge; y += blockSize) {
    for (let x = 0; x < edge; x += blockSize) {
      let red = 0, green = 0, blue = 0, alpha = 0
      for (let row = y; row < y + blockSize; row++) {
        for (let col = x; col < x + blockSize; col++) {
          const i = (row * edge + col) * 4
          const opacity = data[i + 3]
          red += data[i] * opacity
          green += data[i + 1] * opacity
          blue += data[i + 2] * opacity
          alpha += opacity
        }
      }
      if (alpha) {
        pixels[offset] = red / alpha
        pixels[offset + 1] = green / alpha
        pixels[offset + 2] = blue / alpha
        pixels[offset + 3] = alpha / (blockSize * blockSize)
      }
      offset += 4
    }
  }
  return pixels
}

export function cutoutDifference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let error = 0
  let area = 0
  for (let i = 0; i < a.length; i += 4) {
    const alpha = a[i + 3], beta = b[i + 3]
    area += Math.max(alpha, beta)
    error += Math.abs(alpha - beta)
    for (let channel = i; channel < i + 3; channel++) {
      error += Math.abs(a[channel] - b[channel]) * Math.min(alpha, beta) / (3 * 255)
    }
  }
  return area ? error / area : Infinity
}

export async function matchReference(photo: Blob, items: WardrobeItem[], signal: AbortSignal) {
  signal.throwIfAborted()
  const { ratio, pixels } = await thumbnail(photo)
  signal.throwIfAborted()
  const candidates = items.flatMap(({ id, media }) => {
    if (!media?.width || !media.height) return []
    const difference = Math.abs(media.width / media.height / ratio - 1)
    return difference < 0.015 ? [{ id, media, difference }] : []
  }).sort((a, b) => a.difference - b.difference).slice(0, maxCandidates)

  // Bound cold reads even if the entire wardrobe uses the same aspect ratio.
  const matches: { id: string; distance: number }[] = []
  for (let i = 0; i < candidates.length; i += parallelReads) {
    signal.throwIfAborted()
    await Promise.all(candidates.slice(i, i + parallelReads).map(async ({ id, media }) => {
      try {
        let sample = thumbnails.get(media)
        if (!sample) {
          const image = await labelImage({ itemId: id }, signal, edge)
          sample = (await thumbnail(image)).pixels
          thumbnails.set(media, sample)
        }
        matches.push({ id, distance: cutoutDifference(pixels, sample) })
      } catch {
        // A missing image should not block model-based planning.
        signal.throwIfAborted()
      }
    }))
  }
  signal.throwIfAborted()
  return confidentMatch(matches)
}

export function confidentMatch(matches: { id: string; distance: number }[]) {
  matches.sort((a, b) => a.distance - b.distance)
  const [best, second] = matches
  if (best?.distance < 0.045 && (!second || second.distance > best.distance + 0.01)) return best.id
}
