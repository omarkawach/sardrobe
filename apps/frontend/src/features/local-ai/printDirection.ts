import { readWords } from './photoDetails'

type Word = { text: string; confidence: number }

// Require more than one distinct word. Ignore logos, short marks and
// ambiguous reads that score similarly in both directions.
export function printDirection(forward: Word[], reversed: Word[]) {
  function evidence(words: Word[]) {
    const accepted = new Set(words.filter(word =>
      word.confidence >= 80 && /^[a-z]{1,12}(?:-[a-z]+)?$/i.test(word.text) && word.text.length >= 4
    ).map(word => word.text.toLowerCase()))
    return { words: accepted.size, letters: [...accepted].join('').length }
  }
  const a = evidence(forward), b = evidence(reversed)
  if (a.words >= 2 && a.letters >= 9 && a.letters >= b.letters + 7) return 'forward'
  if (b.words >= 2 && b.letters >= 9 && b.letters >= a.letters + 7) return 'reversed'
  return null
}

export async function inspectPrint(image: ImageData, signal: AbortSignal) {
  if (Math.min(image.width, image.height) < 180) return null
  const source = document.createElement('canvas')
  source.width = image.width
  source.height = image.height
  const ctx = source.getContext('2d')
  if (!ctx) return null
  ctx.putImageData(image, 0, 0)
  const panel = document.createElement('canvas')
  // Widen condensed lettering and composite transparent ink before reading.
  const width = panel.width = Math.floor(image.width * 0.54 * 2.5)
  const height = panel.height = Math.floor(image.height * 0.55)
  const ink = panel.getContext('2d', { willReadFrequently: true })
  if (!ink) return null
  ink.fillStyle = '#fff'
  ink.fillRect(0, 0, width, height)
  ink.drawImage(source, image.width * 0.23, image.height * 0.19, image.width * 0.54, image.height * 0.55, 0, 0, width, height)
  const pixels = ink.getImageData(0, 0, width, height)
  const { data } = pixels
  let total = 0
  for (let i = 1; i < data.length; i += 4) total += data[i]
  const dark = total < 128 * width * height
  let textured = 0
  for (let y = 0; y < height; y++) {
    let edges = 0, last = 255
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4
      const shade = dark ? 255 - data[p + 1] : data[p + 1]
      const value = shade < 110 ? 0 : 255
      if (value !== last) edges++
      last = data[p] = data[p + 1] = data[p + 2] = value
    }
    if (edges >= 10) textured++
  }
  // Avoid starting OCR on plain fabric, seams or a single small tag.
  if (textured < height * 0.08) return null
  ink.putImageData(pixels, 0, 0)
  const mirror = document.createElement('canvas')
  mirror.width = width
  mirror.height = height
  const flip = mirror.getContext('2d')
  if (!flip) return null
  flip.translate(width, 0)
  flip.scale(-1, 1)
  flip.drawImage(panel, 0, 0)
  const [normal, reflected] = await readWords([panel, mirror], signal)
  return printDirection(normal, reflected)
}
